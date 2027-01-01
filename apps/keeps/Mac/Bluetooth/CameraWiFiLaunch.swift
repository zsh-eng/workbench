// One instance per Mac gallery session. The launch indication can arrive
// before CoreBluetooth confirms the write. Never overlap those operations.
struct CameraWiFiLaunch {
    enum Action: Equatable {
        case wait, readDetail, delayRetry, sendRetry, join, refused(UInt16?), reserved
    }

    private enum State { case waiting, rejected, reading, delaying, ready, finished }
    private var state = State.waiting
    private var acknowledged = false
    private var retried = false

    mutating func writeAccepted() -> Action {
        acknowledged = true
        return advance()
    }

    mutating func indication(_ bytes: [UInt8]) -> Action {
        guard state != .finished, bytes.count == 2, bytes[1] == 0x80 else { return .wait }
        switch bytes[0] {
        case 0 where state == .waiting: state = .rejected
        case 1: state = .ready
        case 2: state = .waiting // Launching supersedes a pending retry.
        case 3: state = .finished; return .reserved
        default: return .wait
        }
        return advance()
    }

    private mutating func advance() -> Action {
        guard acknowledged else { return .wait }
        switch state {
        case .rejected: state = .reading; return .readDetail
        case .ready: state = .finished; return .join
        default: return .wait
        }
    }

    mutating func detail(_ bytes: [UInt8]) -> Action {
        guard state == .reading else { return .wait }
        let code = bytes.count == 2 ? UInt16(bytes[0]) | UInt16(bytes[1]) << 8 : nil
        // XApp's CameraActionShortTime is the only retryable launch failure.
        if code == 2 && !retried {
            retried = true
            state = .delaying
            return .delayRetry
        }
        state = .finished
        return .refused(code)
    }

    mutating func retryDue() -> Action {
        guard state == .delaying else { return .wait }
        state = .waiting
        acknowledged = false
        return .sendRetry
    }
}
