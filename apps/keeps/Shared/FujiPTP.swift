import Foundation

// The Fuji initialization frame is followed by USB-style PTP containers over TCP.
// One caller owns the stream. An interrupted transaction ends the connection.
protocol CameraStream: AnyObject {
    func send(_ data: Data) async throws
    func readExactly(_ count: Int) async throws -> Data
    func close()
}

enum CameraFault: LocalizedError {
    case invalid(String)
    case response(UInt16, UInt16)
    var errorDescription: String? {
        switch self {
        case .invalid(let message): return message
        case .response(let op, let code):
            return String(format: "Camera rejected %04X (response %04X).", op, code)
        }
    }
}

extension Data {
    mutating func put<T: FixedWidthInteger>(_ value: T) {
        var word = value.littleEndian
        Swift.withUnsafeBytes(of: &word) { append(contentsOf: $0) }
    }

    func word<T: FixedWidthInteger>(_ offset: Int, _: T.Type) throws -> T {
        guard offset >= 0, offset <= count - MemoryLayout<T>.size else {
            throw CameraFault.invalid("Truncated camera reply.")
        }
        return withUnsafeBytes { T(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: T.self)) }
    }

    func ptpString(_ cursor: inout Int) throws -> String {
        let length = Int(try word(cursor, UInt8.self)) * 2
        cursor += 1
        if length == 0 { return "" }
        guard cursor + length <= count, try word(cursor + length - 2, UInt16.self) == 0,
              let text = String(data: dropFirst(cursor).prefix(length - 2), encoding: .utf16LittleEndian)
        else { throw CameraFault.invalid("Invalid camera text.") }
        cursor += length
        return text
    }
}

struct FrameInfo: Equatable, Codable {
    let handle: UInt32
    let filename: String
    let capturedAt: String
    let format: UInt16
    let width, height, storage, size: UInt32
    let orientation: Int?

    init(_ handle: UInt32, _ data: Data) throws {
        self.handle = handle
        storage = try data.word(0, UInt32.self)
        format = try data.word(4, UInt16.self)
        size = try data.word(8, UInt32.self)
        width = try data.word(26, UInt32.self)
        height = try data.word(30, UInt32.self)
        var cursor = 52
        filename = try data.ptpString(&cursor)
        capturedAt = try data.ptpString(&cursor)
        var tag: Int?
        if cursor < data.count {
            _ = try data.ptpString(&cursor) // modification date
            if cursor < data.count {
                let keywords = try data.ptpString(&cursor)
                if keywords.hasPrefix("Orientation:") {
                    tag = Int(keywords.dropFirst(12).trimmingCharacters(in: .whitespaces))
                }
            }
        }
        orientation = tag
    }

    func matchesOriginal(_ other: Self) -> Bool {
        handle == other.handle && storage == other.storage && filename == other.filename &&
        !filename.isEmpty && capturedAt == other.capturedAt && width == other.width &&
        height == other.height && format == 0x3801 && other.format == format &&
        other.size > 0 && other.size < .max
    }
}

final class FujiPTP {
    static let client = "FrameLink-iOS"
    private let stream: CameraStream
    private var transaction: UInt32 = 0
    init(_ stream: CameraStream) { self.stream = stream }

    static func hello() -> Data {
        var data = Data()
        for value: UInt32 in [82, 1, 0x8f53e4f2, 0x5d48a5ad, 0x0b7fb287, 0xd0ded5d3, 0] {
            data.put(value)
        }
        for unit in client.utf16 { data.put(unit) }
        data.append(Data(count: 82 - data.count))
        return data
    }

    static func handles(_ payload: Data) throws -> [UInt32] {
        let count = Int(try payload.word(0, UInt32.self))
        guard count <= 100_000, payload.count == 4 + 4 * count else {
            throw CameraFault.invalid("Invalid D621 handle list length.")
        }
        // The length check covers the whole table. Borrow its bytes once, even
        // for a full card, and preserve camera order while checking uniqueness.
        var unique = Set<UInt32>(minimumCapacity: count)
        return try payload.withUnsafeBytes { (table: UnsafeRawBufferPointer) in
            try (0..<count).map { index in
                let raw = table.loadUnaligned(fromByteOffset: 4 + index * 4, as: UInt32.self)
                let handle = UInt32(littleEndian: raw)
                guard handle != 0, handle != .max, unique.insert(handle).inserted else {
                    throw CameraFault.invalid("Invalid or repeated D621 handle.")
                }
                return handle
            }
        }
    }

    private func packet(_ maxSize: Int) async throws -> Data {
        let prefix = try await stream.readExactly(4)
        let size = Int(try prefix.word(0, UInt32.self))
        guard (8...maxSize).contains(size) else { throw CameraFault.invalid("Invalid camera packet length.") }
        let rest = try await stream.readExactly(size - 4)
        guard rest.count == size - 4 else { throw CameraFault.invalid("Short camera packet.") }
        return prefix + rest
    }

    @discardableResult
    private func request(_ op: UInt16, _ params: [UInt32] = [], write: Data? = nil,
                         limit: Int = 4_194_304) async throws -> Data {
        try Task.checkCancellation()
        transaction += 1
        func container(_ type: UInt16, _ body: Data) -> Data {
            var data = Data()
            data.put(UInt32(12 + body.count)); data.put(type); data.put(op); data.put(transaction)
            data.append(body)
            return data
        }
        var args = Data()
        for p in params { args.put(p) }
        try await stream.send(container(1, args))
        if let write { try await stream.send(container(2, write)) }
        var reply = try await packet(limit + 12)
        var body = Data()
        if try reply.word(4, UInt16.self) == 2 {
            guard write == nil, try reply.word(6, UInt16.self) == op,
                  try reply.word(8, UInt32.self) == transaction else {
                throw CameraFault.invalid("Unexpected PTP data.")
            }
            body = Data(reply.dropFirst(12))
            reply = try await packet(32)
        }
        guard try reply.word(4, UInt16.self) == 3,
              try reply.word(8, UInt32.self) == transaction else {
            throw CameraFault.invalid("Unexpected PTP response.")
        }
        let code = try reply.word(6, UInt16.self)
        guard code == 0x2001 else { throw CameraFault.response(op, code) }
        return body
    }

    private func set(_ property: UInt32, _ value: UInt16) async throws {
        var data = Data(); data.put(value)
        try await request(0x1016, [property], write: data)
    }

    func open(trace: ConnectionTrace? = nil) async throws -> [UInt32] {
        trace?.mark(.initialize)
        try await stream.send(Self.hello())
        let ack = try await packet(4096)
        guard ack.count >= 28, try ack.word(4, UInt32.self) == 2 else {
            throw CameraFault.invalid("Fuji initialization failed. Check this phone's pairing.")
        }
        try await Task.sleep(for: .milliseconds(50))
        trace?.mark(.session_open)
        try await request(0x1002, [1])
        trace?.mark(.access_wait)
        let deadline = ContinuousClock.now + .seconds(20)
        var state: UInt32 = 0
        repeat {
            let events = try await request(0x1015, [0xd212])
            let count = Int(try events.word(0, UInt16.self))
            guard events.count >= 2 + count * 6 else { throw CameraFault.invalid("Short D212 event list.") }
            for i in 0..<count where try events.word(2 + i * 6, UInt16.self) == 0xdf00 {
                state = try events.word(4 + i * 6, UInt32.self)
            }
            if state != 0 { break }
            try await Task.sleep(for: .milliseconds(200))
        } while ContinuousClock.now < deadline
        guard state == 6 else { throw CameraFault.invalid("Camera access unavailable (state \(state)).") }
        trace?.mark(.gallery_setup)
        for property: UInt32 in [0xdf22, 0xdf25, 0xdf21, 0xdf24] {
            try await request(0x1015, [property])
        }
        try await set(0xdf01, 20)
        try await request(0x1015, [0xd212])
        let version = try await request(0x1015, [0xdf28])
        guard version.count == 4 else { throw CameraFault.invalid("Unexpected photo view version.") }
        try await request(0x1016, [0xdf28], write: version)
        try await set(0xd226, 0)
        try await set(0xd227, 0)
        try await request(0x9054, [0x10000001])
        try await request(0x9055, [0x10000001])
        try await request(0x9050)
        try await request(0x1015, [0xd22b])
        try await request(0x9053, [0, 30_000])
        trace?.mark(.object_list)
        try await request(0x1015, [0xd620])
        return try Self.handles(await request(0x1015, [0xd621]))
    }

    private func info(_ handle: UInt32) async throws -> FrameInfo {
        try FrameInfo(handle, await request(0x1008, [handle], limit: 65_536))
    }

    func preview(_ handle: UInt32) async throws -> (FrameInfo, Data) {
        let (metadata, jpeg) = try await preview(handle, reuse: { _ in false })
        guard let jpeg else { throw CameraFault.invalid("Missing preview.") }
        return (metadata, jpeg)
    }

    func preview(_ handle: UInt32, reuse: (FrameInfo) -> Bool) async throws -> (FrameInfo, Data?) {
        let metadata = try await info(handle)
        if reuse(metadata) { return (metadata, nil) }
        return (metadata, try await request(0x100a, [handle]))
    }

    // Only this PTP session can reuse its own completed, private focus file.
    private var focused: (metadata: FrameInfo, url: URL, size: UInt32)?

    private func clearFocus() {
        if let focused { try? FileManager.default.removeItem(at: focused.url) }
        focused = nil
    }

    deinit { clearFocus() }

    // The caller discards this session on any error. Never resume a failed command.
    func download(_ expected: FrameInfo, into folder: URL,
                  forFocus: Bool = false, firstChunk: ((Data) -> Void)? = nil,
                  onSource: (Bool) -> Void = { _ in },
                  progress: (UInt32, UInt32) async -> Void) async throws -> URL {
        let handle = expected.handle
        guard expected.format == 0x3801, try await info(handle) == expected else {
            throw CameraFault.invalid("The frame changed. Reconnect and select it again.")
        }
        let manager = FileManager.default
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        // URL resource values can be cached even after the OS evicts a file.
        if let focused, focused.metadata == expected,
           let values = try? manager.attributesOfItem(atPath: focused.url.path),
           values[.type] as? FileAttributeType == .typeRegular,
           (values[.size] as? NSNumber)?.uint64Value == UInt64(focused.size) {
            if forFocus { return focused.url }
            onSource(true)
            let temp = folder.appendingPathComponent(".\(UUID()).partial")
            defer { try? manager.removeItem(at: temp) }
            try manager.copyItem(at: focused.url, to: temp)
            try Task.checkCancellation()
            await progress(focused.size, focused.size)
            return try publish(temp, metadata: expected, into: folder)
        }
        if forFocus { clearFocus() }
        onSource(false)
        try await set(0xd226, 2)
        let original = try await info(handle)
        guard expected.matchesOriginal(original) else { throw CameraFault.invalid("Original metadata changed.") }
        let temp = folder.appendingPathComponent(".\(UUID()).partial")
        try Data().write(to: temp, options: .withoutOverwriting)
        defer { try? manager.removeItem(at: temp) }
        let file = try FileHandle(forWritingTo: temp)
        defer { try? file.close() }
        var offset: UInt32 = 0
        while offset < original.size {
            let length = min(1_048_576, original.size - offset)
            let data = try await request(0x101b, [handle, offset, length], limit: Int(length))
            guard !data.isEmpty, data.count <= length, offset != 0 || data.starts(with: [0xff, 0xd8]) else {
                throw CameraFault.invalid("Invalid JPEG transfer.")
            }
            try file.write(contentsOf: data)
            if offset == 0, data.count < original.size { firstChunk?(data) }
            offset += UInt32(data.count)
            await progress(offset, original.size)
        }
        try file.synchronize()
        try file.close()
        try await set(0xd226, 0)
        try Task.checkCancellation()
        if forFocus {
            let target = folder.appendingPathComponent("\(UUID()).jpg")
            try manager.moveItem(at: temp, to: target)
            focused = (expected, target, original.size)
            return target
        }
        return try publish(temp, metadata: original, into: folder)
    }

    private func publish(_ temp: URL, metadata original: FrameInfo, into folder: URL) throws -> URL {
        try Task.checkCancellation()
        let handle = original.handle
        let manager = FileManager.default
        let safe = original.filename.utf8.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || [45, 46, 95].contains($0)
        } && original.filename.lowercased().hasSuffix(".jpg")
        let name = safe ? original.filename : "Frame-\(handle).JPG"
        let target = folder.appendingPathComponent(name)
        do { try manager.linkItem(at: temp, to: target); return target }
        catch CocoaError.fileWriteFileExists {
            let alternate = folder.appendingPathComponent("\(UUID().uuidString.prefix(8))-\(name)")
            try manager.linkItem(at: temp, to: alternate)
            return alternate
        }
    }

    func finish() async {
        clearFocus()
        _ = try? await request(0x1003)
        stream.close()
    }
}
