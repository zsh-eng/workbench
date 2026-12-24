import CoreBluetooth
import Foundation
import Network
#if FRAME_LINK_AUTO_JOIN
import NetworkExtension
#endif

struct CameraNetwork {
    let name: String
    let password: String
}

// Keep diagnostics separate from the short, contextual instructions in Setup.
enum ConnectionStep: String {
    case searching = "Bluetooth"
    case pairing = "Select PAIRING on the X‑T30 III"
    case linking = "Connecting over Bluetooth"
    case refreshing = "Refreshing pairing"
    case match = "Confirm the number on both devices"
    case registering = "Waiting for camera confirmation"
    case reading = "Reading camera network"
    case starting = "Starting camera Wi-Fi"
    case join = "Join the camera network"
    case network = "Connecting to camera Wi-Fi"
    case opening = "Opening gallery"
}

// One fresh instance per attempt. CoreBluetooth callbacks run on the main queue.
final class CameraLink: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private var central: CBCentralManager?
    private var camera: CBPeripheral?
    private var attributes = [CBUUID: CBCharacteristic]()
    private var services = Set<CBService>()
    private var subscriptions = Set<CBUUID>()
    private var ssid = "", password = ""
    private var joining = false
    private(set) var manualNetwork: CameraNetwork?

    func confirmManualJoin() {
        guard manualNetwork != nil, let completion else { return }
        manualNetwork = nil
        timeout?.cancel()
        self.completion = nil
        completion.resume()
    }
    private var waitingForAP = false
    private var completion: CheckedContinuation<Void, Error>?
    private var timeout: Task<Void, Never>?
    private let status: (ConnectionStep) -> Void
    static let savedKey = "PairedCamera"
    static var pairedID: UUID? {
        UserDefaults.standard.string(forKey: savedKey).flatMap(UUID.init)
    }
    static var hasSavedCamera: Bool { pairedID != nil }
    private var registrationConfirmed = false
    private var geotagRequests = 0
    private var identifying = false

    private let trace: ConnectionTrace
    init(trace: ConnectionTrace, status: @escaping (ConnectionStep) -> Void) {
        self.trace = trace
        self.status = status
    }

    @MainActor func join() async throws {
        try await withCheckedThrowingContinuation { continuation in
            completion = continuation
            central = CBCentralManager(delegate: self, queue: nil)
            timeout = Task { [weak self] in
                try? await Task.sleep(for: .seconds(90))
                if !Task.isCancelled {
                    self?.trace.mark(.timeout)
                    self?.fail("Connection timed out. Check camera power and pairing.")
                }
            }
        }
    }

    func stop() {
        timeout?.cancel()
        central?.stopScan()
        if let camera { central?.cancelPeripheralConnection(camera) }
        central?.delegate = nil; camera?.delegate = nil
        completion?.resume(throwing: CancellationError()); completion = nil
        manualNetwork = nil
        password = ""; ssid = ""
    }

    private func fail(_ message: String) {
        guard let completion else { return }
        self.completion = nil
        stop()
        completion.resume(throwing: CameraFault.invalid(message))
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            if let id = UserDefaults.standard.string(forKey: Self.savedKey).flatMap(UUID.init),
               let known = central.retrievePeripherals(withIdentifiers: [id]).first {
                registrationConfirmed = true
                connect(known)
            } else {
                status(.pairing)
                central.scanForPeripherals(withServices: nil)
            }
        case .unknown, .resetting: break
        default: fail("Enable Bluetooth and allow Frame Link to use it.")
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData ad: [String: Any], rssi: NSNumber) {
        let name = ad[CBAdvertisementDataLocalNameKey] as? String ?? peripheral.name ?? ""
        guard camera == nil, name.uppercased().contains("X-T30 III"),
              let company = ad[CBAdvertisementDataManufacturerDataKey] as? Data,
              company.starts(with: [0xd8, 0x04]) else { return }
        central.stopScan()
        connect(peripheral)
    }

    private func connect(_ peripheral: CBPeripheral) {
        status(.linking)
        camera = peripheral; peripheral.delegate = self
        central?.connect(peripheral)
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        fail("Bluetooth connection failed.")
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if !joining { fail("Bluetooth disconnected during setup.") }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        trace.mark(.services)
        peripheral.discoverServices(nil)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let all = peripheral.services, !all.isEmpty else { return fail("No camera services.") }
        services = Set(all)
        for service in all { peripheral.discoverCharacteristics(nil, for: service) }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil else { return fail("Cannot read Bluetooth services.") }
        for c in service.characteristics ?? [] { attributes[c.uuid] = c }
        services.remove(service)
        guard services.isEmpty else { return }
        guard let secure = attributes[FujiUUID.secureStatus],
              [FujiUUID.identifier, FujiUUID.ssid, FujiUUID.password, FujiUUID.functionLaunchRequest,
               FujiUUID.indication1].allSatisfy({ attributes[$0] != nil }) else {
            return fail("The camera lacks a required import service.")
        }
        status(registrationConfirmed ? .refreshing : .match)
        peripheral.readValue(for: secure)
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        guard completion != nil else { return }
        guard error == nil, let data = c.value else { return fail("Camera Bluetooth read failed.") }
        switch c.uuid {
        case FujiUUID.secureStatus:
            guard data.count == 4 else { return fail("Unexpected pairing reply.") }
            var ack = data; ack[3] = 0x20
            p.writeValue(ack, for: c, type: .withResponse)
        case FujiUUID.notification1 where data.starts(with: [2, 0]):
            registrationConfirmed = true; handoffIfReady(p)
        case FujiUUID.geotagUpdate where data.starts(with: [1, 0]):
            geotagRequests += 1
            if geotagRequests >= 2 { registrationConfirmed = true; handoffIfReady(p) }
        case FujiUUID.ssid where identifying && ssid.isEmpty:
            ssid = String(decoding: data.prefix(while: { $0 != 0 }), as: UTF8.self)
            guard !ssid.isEmpty else { return fail("Camera network name missing.") }
            p.readValue(for: attributes[FujiUUID.password]!)
        case FujiUUID.password where identifying && !ssid.isEmpty:
            password = String(decoding: data.prefix(while: { $0 != 0 }), as: UTF8.self)
            guard !password.isEmpty else { return fail("Camera Wi-Fi password missing.") }
            status(.starting)
            waitingForAP = true
            p.writeValue(Data([3, 0]), for: attributes[FujiUUID.functionLaunchRequest]!, type: .withResponse)
        case FujiUUID.indication1 where waitingForAP:
            if data.starts(with: [0, 0x80]) { return fail("Camera Wi-Fi did not start. Check shooting mode.") }
            guard data.starts(with: [1, 0x80]) else { return }
            trace.mark(.ap_ready)
            waitingForAP = false; joining = true
            #if FRAME_LINK_AUTO_JOIN
            status(.join)
            let config = NEHotspotConfiguration(ssid: ssid, passphrase: password, isWEP: false)
            config.joinOnce = true
            password = ""
            NEHotspotConfigurationManager.shared.apply(config) { [weak self] error in
                DispatchQueue.main.async {
                    guard let self, let completion = self.completion else { return }
                    if let error = error as NSError?,
                       !(error.domain == NEHotspotConfigurationErrorDomain &&
                         error.code == NEHotspotConfigurationError.alreadyAssociated.rawValue) {
                        return self.fail("Wi-Fi join failed (\(error.code)).")
                    }
                    self.timeout?.cancel()
                    self.completion = nil
                    completion.resume()
                }
            }
            #else
            manualNetwork = CameraNetwork(name: ssid, password: password)
            password = ""
            timeout?.cancel()
            timeout = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(90))
                guard !Task.isCancelled, let self, self.manualNetwork != nil else { return }
                self.trace.mark(.timeout)
                self.fail("Camera Wi-Fi timed out. Reconnect and join in Settings.")
            }
            status(.join)
            #endif
        default: break
        }
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        guard error == nil else { return fail("Camera did not accept the Bluetooth request.") }
        switch c.uuid {
        case FujiUUID.secureStatus:
            p.writeValue(Data(FujiPTP.client.utf8), for: attributes[FujiUUID.identifier]!, type: .withResponse)
        case FujiUUID.identifier:
            if !registrationConfirmed { status(.registering) }
            for id in [FujiUUID.indication1, FujiUUID.indication2, FujiUUID.notification1,
                       FujiUUID.geotagUpdate, FujiUUID.notification3, FujiUUID.ssid, FujiUUID.notification5,
                       FujiUUID.notification6, FujiUUID.notification7, FujiUUID.notification8,
                       FujiUUID.notification9, FujiUUID.notification10, FujiUUID.geotagSyncInterval] {
                guard let attr = attributes[id], !attr.properties.intersection([.notify, .indicate]).isEmpty else { continue }
                subscriptions.insert(id)
                p.setNotifyValue(true, for: attr)
            }
            if !subscriptions.contains(FujiUUID.indication1) { fail("Missing Wi-Fi status channel.") }
        default: break
        }
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        if c.uuid == FujiUUID.indication1 && !c.isNotifying { return fail("Camera Wi-Fi status unavailable.") }
        subscriptions.remove(c.uuid)
        handoffIfReady(p)
    }

    private func handoffIfReady(_ p: CBPeripheral) {
        guard subscriptions.isEmpty, registrationConfirmed, !identifying,
              attributes[FujiUUID.indication1]?.isNotifying == true else { return }
        identifying = true
        UserDefaults.standard.set(p.identifier.uuidString, forKey: Self.savedKey)
        status(.reading)
        p.readValue(for: attributes[FujiUUID.ssid]!)
    }
}

final class CameraTCP: CameraStream {
    private let queue = DispatchQueue(label: "FrameLink.TCP")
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
