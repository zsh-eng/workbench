import Foundation
import Network

final class CameraTCP: CameraStream {
    private let queue = DispatchQueue(label: "Keeps.TCP")
    private let connection: NWConnection
    // Accessed only on the serial connection queue. A cancellation can race readiness.
    private var resolved = false
    init() {
        let settings = NWProtocolTCP.Options()
        settings.noDelay = true
        let parameters = NWParameters(tls: nil, tcp: settings)
        parameters.requiredInterfaceType = .wifi
        connection = NWConnection(host: "192.168.0.1", port: 55740, using: parameters)
    }

    func connect() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let expiry = DispatchWorkItem { [weak self] in self?.close() }
            connection.stateUpdateHandler = { [self] state in
                guard !resolved else { return }
                switch state {
                case .ready, .failed, .cancelled:
                    resolved = true
                    expiry.cancel()
                    connection.stateUpdateHandler = nil
                    if case .ready = state { continuation.resume() }
                    else { continuation.resume(throwing: CameraFault.invalid("Camera photo service unavailable.")) }
                default: break
                }
            }
            queue.asyncAfter(deadline: .now() + 3, execute: expiry)
            connection.start(queue: queue)
        }
    }

    func close() { connection.cancel() }

    func send(_ data: Data) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            connection.send(content: data, completion: .contentProcessed { error in
                if let error { continuation.resume(throwing: error) }
                else { continuation.resume() }
            })
        }
    }

    func readExactly(_ count: Int) async throws -> Data {
        var data = Data()
        data.reserveCapacity(count)
        while data.count < count {
            let remaining = count - data.count
            let chunk: Data = try await withCheckedThrowingContinuation { continuation in
                connection.receive(minimumIncompleteLength: min(remaining, 64 * 1024), maximumLength: remaining) { bytes, _, _, error in
                    if let bytes, !bytes.isEmpty { continuation.resume(returning: bytes) }
                    else { continuation.resume(throwing: error ?? CameraFault.invalid("Camera connection closed.")) }
                }
            }
            data.append(chunk)
        }
        return data
    }
}
