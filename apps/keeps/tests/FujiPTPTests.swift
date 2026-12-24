import Foundation

// Independent response script for the phone's packet implementation. No radio or socket.
private final class CameraScript: CameraStream {
    var incoming = Data()
    var ops = [UInt16]()
    var original = false
    var transaction: UInt32 = 0
    var property: UInt32 = 0
    var swapped = false
    var short = false
    var badTransaction = false
    var writes = [UInt16]()
    var offsets = [UInt32]()
    static let file = Data([255,216]) + Data(repeating: 45, count: 1_048_607) + Data([255,217])

    func reply(_ op: UInt16, _ payload: Data? = nil) {
        if let payload {
            incoming.put(UInt32(payload.count + 12))
            incoming.put(UInt16(2)); incoming.put(op)
            incoming.put(transaction); incoming.append(payload)
        }
        incoming.append(contentsOf: [12,0,0,0,3,0,1,32])
        incoming.put(badTransaction ? transaction + 1 : transaction)
    }
    func send(_ data: Data) async throws {
        let length = try data.word(0, UInt32.self)
        precondition(length == data.count)
        if transaction == 0 && data.count == 82 {
            precondition(data.prefix(12) == Data([82,0,0,0,1,0,0,0,242,228,83,143]))
            precondition(String(data: data.dropFirst(28).prefix(26), encoding: .utf16LittleEndian) == "FrameLink-iOS")
            incoming = Data([68,0,0,0,2,0,0,0]) + Data(count: 60)
            return
        }
        let kind = try data.word(4, UInt16.self)
        let op = try data.word(6, UInt16.self)
        let tx = try data.word(8, UInt32.self)
        if kind == 2 {
            precondition(tx == transaction && op == 0x1016)
            if property == 0xd226 {
                let mode = try data.word(12, UInt16.self)
                writes.append(mode)
                original = mode == 2
            }
            return reply(op)
        }
        transaction += 1
        precondition(tx == transaction && kind == 1)
        ops.append(op)
        let first: UInt32 = data.count >= 16 ? try data.word(12, UInt32.self) : 0
        switch op {
        case 0x1002: precondition(first == 1 && tx == 1); reply(op)
        case 0x1016: property = first
        case 0x1015:
            switch first {
            case 0xd212: reply(op, Data([1,0,0,223,6,0,0,0]))
            case 0xd621: reply(op, Data([2,0,0,0,7,0,0,0,42,0,0,0]))
            default: reply(op, Data([3,0,0,0]))
            }
        case 0x9053:
            precondition(Array(data.suffix(8)) == [0,0,0,0,48,117,0,0])
            reply(op)
        case 0x1008:
            var info = Data([1,0,0,0,1,56,0,0])
            info.put(UInt32(original ? Self.file.count : 167936))
            info.append(Data(count: 14))
            info.append(contentsOf: [96,24,0,0,64,16,0,0])
            info.append(Data(count: 18))
            for text in [original && swapped ? "OTHER.JPG" : "DSCF3058.JPG", "20260830T065659", "", "Orientation: 8"] {
                info.append(UInt8(text.utf16.count + 1))
                info.append(text.data(using: .utf16LittleEndian)!)
                info.append(contentsOf: [0,0])
            }
            reply(op, info)
        case 0x100a: reply(op, Data([255,216,255,217]))
        case 0x101b:
            let start = try data.word(16, UInt32.self)
            let count = try data.word(20, UInt32.self)
            precondition(original && count <= 1_048_576)
            offsets.append(start)
            reply(op, short && start > 0 ? Data() : Data(Self.file.dropFirst(Int(start)).prefix(Int(count))))
        case 0x9054, 0x9055, 0x9050, 0x1003: reply(op)
        default: preconditionFailure("Unexpected operation \(op)")
        }
    }

    func readExactly(_ count: Int) async throws -> Data {
        guard incoming.count >= count else { throw CameraFault.invalid("Short reply") }
        let value = Data(incoming.prefix(count))
        incoming.removeFirst(count)
        return value
    }

    func close() {}
}

@main struct FujiPTPTests {
    static func main() async throws {
        for invalid in [[], [1,0,0,0], [1,0,0,0,0,0,0,0], [1,0,0,0,255,255,255,255],
                        [2,0,0,0,1,0,0,0,1,0,0,0]] as [[UInt8]] {
            precondition((try? FujiPTP.handles(Data(invalid))) == nil)
        }
        let large = (1...100_000).reduce(into: Data([160,134,1,0])) { $0.put(UInt32($1)) }
        let start = ContinuousClock.now
        let handles = try FujiPTP.handles(large)
        precondition(handles.count == 100_000 && handles.first == 1 && handles.last == 100_000)
        print("D621 decode + validate 100,000 handles: \(start.duration(to: .now))")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let script = CameraScript()
        let ptp = FujiPTP(script)
        let traceFolder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: traceFolder) }
        let trace = ConnectionTrace(directory: traceFolder, mode: .fixture)
        let list = try await ptp.open(trace: trace)
        trace.mark(.closed)
        ConnectionTrace.flushForTesting()
        let sequence = try Data(contentsOf: trace.url).split(separator: 10).map {
            try JSONDecoder().decode(ConnectionTrace.Point.self, from: $0).event
        }
        precondition(sequence == [.start, .initialize, .session_open, .access_wait, .gallery_setup, .object_list, .closed])
        precondition(list == [7,42])
        let (info, _) = try await ptp.preview(7)
        precondition(info.orientation == 8 && info.width == 6240 && info.size == 167936)
        precondition(script.ops.suffix(2) == [0x1008, 0x100a] && script.ops.filter { $0 == 0x1008 }.count == 1)
        var updates = [UInt32]()
        let first = try await ptp.download(info, into: folder) { current, total in
            precondition(total == CameraScript.file.count)
            updates.append(current)
        }
        let content = try Data(contentsOf: first)
        precondition(content == CameraScript.file && script.offsets == [0, 1048576])
        precondition(updates == [1048576, UInt32(content.count)] && script.writes == [0,2,0])
        let second = try await ptp.download(info, into: folder) { _,_ in }
        precondition(first != second)
        let (checked, cached) = try await ptp.preview(7) { $0 == info }
        precondition(checked == info && cached == nil && script.ops.last == 0x1008)
        let (_, refreshed) = try await ptp.preview(42) { $0 == info }
        precondition(refreshed != nil && script.ops.suffix(2) == [0x1008, 0x100a])
        let privateFolder = traceFolder.appendingPathComponent("focus")
        var prefixes = [Data]()
        let focused = try await ptp.download(info, into: privateFolder, forFocus: true,
            firstChunk: { prefixes.append($0) }) { _, _ in }
        precondition(prefixes == [CameraScript.file.prefix(1_048_576)])
        let before = script.ops.count
        let reused = try await ptp.download(info, into: folder) { received, total in
            precondition(received == total && total == CameraScript.file.count)
        }
        precondition(script.ops.dropFirst(before).elementsEqual([0x1008]), "Expected only a live metadata check")
        let reusedBytes = try Data(contentsOf: reused)
        precondition(reusedBytes == CameraScript.file)
        try FileManager.default.removeItem(at: reused)
        // A purged cache file must fall back to the normal verified transfer.
        try FileManager.default.removeItem(at: focused)
        let restored = try await ptp.download(info, into: privateFolder, forFocus: true) { _,_ in }
        precondition(script.offsets.count == 8)
        await ptp.finish()
        precondition(!FileManager.default.fileExists(atPath: restored.path))
        print("PASS: verified warm previews, one first-chunk callback, local import reuse, eviction and cleanup")
        for failure in ["changed", "short", "transaction"] {
            let script = CameraScript()
            let client = FujiPTP(script)
            _ = try await client.open()
            script.badTransaction = failure == "transaction"
            script.swapped = failure == "changed"
            script.short = failure == "short"
            do {
                _ = try await client.download(info, into: folder) { _,_ in }
                preconditionFailure("Accepted \(failure)")
            } catch is CameraFault {}
            let output = try FileManager.default.contentsOfDirectory(atPath: folder.path)
            precondition(output.count == 2)
        }
        print("PASS: Fuji initialization, D212, gallery setup, sparse handles, orientation, multi-chunk JPEG, collisions and rejection paths")
    }
}
