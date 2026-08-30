import CoreBluetooth
import Darwin
import Foundation

private enum ProbeCommand: String {
    case scan
    case pair
}

private struct Options {
    let command: ProbeCommand
    var nameFilter: String?
    var clientName = "libfuji-mac"
    var timeout: TimeInterval
    var holdAfterPairing: TimeInterval = 15

    static func parse(_ arguments: [String]) throws -> Options {
        guard let commandText = arguments.first,
              let command = ProbeCommand(rawValue: commandText) else {
            throw ProbeError.usage("The first argument must be 'scan' or 'pair'.")
        }

        var options = Options(command: command, timeout: command == .scan ? 15 : 90)
        var index = 1
        while index < arguments.count {
            switch arguments[index] {
            case "--name":
                index += 1
                guard index < arguments.count else {
                    throw ProbeError.usage("--name requires a value.")
                }
                options.nameFilter = arguments[index]
            case "--client-name":
                index += 1
                guard index < arguments.count else {
                    throw ProbeError.usage("--client-name requires a value.")
                }
                options.clientName = arguments[index]
            case "--timeout":
                index += 1
                guard index < arguments.count,
                      let seconds = TimeInterval(arguments[index]), seconds > 0 else {
                    throw ProbeError.usage("--timeout requires a positive number of seconds.")
                }
                options.timeout = seconds
            case "--hold":
                index += 1
                guard index < arguments.count,
                      let seconds = TimeInterval(arguments[index]), seconds >= 5 else {
                    throw ProbeError.usage("--hold requires at least 5 seconds.")
                }
                options.holdAfterPairing = seconds
            default:
                throw ProbeError.usage("Unknown option '\(arguments[index])'.")
            }
            index += 1
        }
        return options
    }
}

private enum ProbeError: Error {
    case usage(String)
}

private func printUsage() {
    print("fuji-bt-probe scan [--name TEXT] [--timeout SECONDS]")
    print("fuji-bt-probe pair [--name TEXT] [--client-name NAME] [--timeout SECONDS] [--hold SECONDS]")
}

private final class AttemptLogger {
    private let handle: FileHandle?
    let path: String?

    init(commandLine: [String]) {
        let directory = "probe-logs"
        try? FileManager.default.createDirectory(
            atPath: directory,
            withIntermediateDirectories: true
        )

        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd'T'HH-mm-ssZ"
        let timestamp = formatter.string(from: Date())
        let path = "\(directory)/bluetooth-\(timestamp)-\(getpid()).log"
        if FileManager.default.createFile(atPath: path, contents: nil),
           let handle = FileHandle(forWritingAtPath: path) {
            self.path = path
            self.handle = handle
            writeFile("Started: \(timestamp)\n")
            writeFile("Command: \(commandLine.joined(separator: " "))\n")
            log("Attempt log: \(path)")
        } else {
            self.path = nil
            self.handle = nil
            print("Warning: could not create a Bluetooth attempt log.")
        }
    }

    deinit {
        try? handle?.close()
    }

    func log(_ message: String) {
        let line = "\(message)\n"
        FileHandle.standardOutput.write(Data(line.utf8))
        writeFile(line)
    }

    func finish(status: Int32) {
        let formatter = ISO8601DateFormatter()
        writeFile("Finished: \(formatter.string(from: Date()))\n")
        writeFile("Exit status: \(status)\n")
        try? handle?.synchronize()
    }

    private func writeFile(_ text: String) {
        handle?.write(Data(text.utf8))
        try? handle?.synchronize()
    }
}

private enum FujiUUID {
    static let secureAdvertised = CBUUID(string: "a9d2b304-e8d6-4902-8336-352b772d7597")
    static let securePairService = CBUUID(string: "123d8f06-62a1-4935-9322-833c531ee225")
    static let secureStatus = CBUUID(string: "f557d96b-8284-4667-8793-b971c1deca2a")
    static let legacyPairService = CBUUID(string: "91f1de68-dff6-466e-8b65-ff13b0f16fb8")
    static let legacyPair = CBUUID(string: "aba356eb-9633-4e60-b73f-f52516dbd671")
    static let identifier = CBUUID(string: "85b9163e-62d1-49ff-a6f5-054b4630d4a1")

    static let configService = CBUUID(string: "4c0020fe-f3b6-40de-acc9-77d129067b14")
    static let indication1 = CBUUID(string: "a68e3f66-0fcc-4395-8d4c-aa980b5877fa")
    static let indication2 = CBUUID(string: "bd17ba04-b76b-4892-a545-b73ba1f74dae")
    static let notification1 = CBUUID(string: "f9150137-5d40-4801-a8dc-f7fc5b01da50")
    static let geotagUpdate = CBUUID(string: "ad06c7b7-f41a-46f4-a29a-712055319122")
    static let notification6 = CBUUID(string: "e6692c5c-b7cd-44f4-95fc-eda07ce32560")
    static let indication3 = CBUUID(string: "049ec406-ef75-4205-a390-08fe209c51f0")

    static let notification3Service = CBUUID(string: "804daa8e-ffeb-4ab3-8e75-6edd7303208d")
    static let notification3 = CBUUID(string: "7170fd5a-56d9-4c19-b043-7a7047d8e1a0")
    static let notificationXService = CBUUID(string: "4e941240-d01d-46b9-a5ea-67636806830b")
    static let ssid = CBUUID(string: "bf6dc9cf-3606-4ec9-a4c8-d77576e93ea4")
    static let notification5 = CBUUID(string: "75823784-fbb7-4b71-abae-cd9a34072e3c")
    static let notification7 = CBUUID(string: "aab609c4-94dd-4d89-bc60-665d5090b828")
    static let notification8 = CBUUID(string: "2a125640-706d-4dd1-b420-c0f4ab93c361")
    static let notification9 = CBUUID(string: "82a9f452-c5ce-4ef5-8203-3fc9a47f8171")
    static let notification10 = CBUUID(string: "deef7187-3f43-4364-9e22-11a8c8a15951")
    static let geotagSyncInterval = CBUUID(string: "c95d91ae-b247-4d6d-8661-7dd5d6a0f85b")
}

private enum PairMode: String, Codable {
    case secure
    case legacy
}

private enum PairStage {
    case scanning
    case discovering
    case readingSecureStatus
    case writingSecureStatus
    case writingLegacyToken
    case writingIdentifier
    case subscribing
    case waitingForCamera
    case complete
}

private struct SavedPairing: Codable {
    let peripheralIdentifier: String
    let cameraName: String
    let mode: PairMode
    let manufacturerDataHex: String
    let clientName: String
    let pairedAt: String
}

private final class FujiBluetoothProbe: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private static let fujiCompanyID: UInt16 = 0x04d8

    private let options: Options
    private let logger: AttemptLogger
    private var central: CBCentralManager!
    private var timeoutTimer: Timer?
    private var selectedPeripheral: CBPeripheral?
    private var selectedName = "Unknown Fujifilm camera"
    private var manufacturerData = Data()
    private var pairMode: PairMode?
    private var stage = PairStage.scanning
    private var discoveredCharacteristics: [String: CBCharacteristic] = [:]
    private var pendingServices = Set<String>()
    private var pendingSubscriptions = Set<String>()
    private var seenPeripherals = Set<UUID>()
    private var cameraConfirmedSession = false
    private var geotagUpdateRequests = 0

    init(options: Options, logger: AttemptLogger) {
        self.options = options
        self.logger = logger
        super.init()
        central = CBCentralManager(
            delegate: self,
            queue: nil,
            options: [CBCentralManagerOptionShowPowerAlertKey: true]
        )
        timeoutTimer = Timer.scheduledTimer(withTimeInterval: options.timeout, repeats: false) {
            [weak self] _ in
            guard let self else { return }
            if options.command == .scan {
                self.logger.log("Scan window completed.")
                self.finish(status: 0)
            } else {
                self.fail("Timed out after \(Int(options.timeout)) seconds.")
            }
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            logger.log("Bluetooth is ready. Scanning for Fujifilm advertisements...")
            central.scanForPeripherals(
                withServices: nil,
                options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
            )
        case .unauthorized:
            fail("Bluetooth access is not authorized. Allow it in System Settings > Privacy & Security > Bluetooth.")
        case .unsupported:
            fail("This Mac does not support Bluetooth Low Energy.")
        case .poweredOff:
            fail("Bluetooth is off.")
        default:
            logger.log("Waiting for Bluetooth. Current state: \(central.state.rawValue)")
        }
    }

    func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        guard let data = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data,
              data.count >= 3 else {
            return
        }
        let bytes = [UInt8](data)
        let companyID = UInt16(bytes[0]) | (UInt16(bytes[1]) << 8)
        guard companyID == Self.fujiCompanyID else { return }

        let advertisedName = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        let name = peripheral.name ?? advertisedName ?? "Unnamed Fujifilm camera"
        if let filter = options.nameFilter,
           !name.localizedCaseInsensitiveContains(filter) {
            return
        }

        let services = advertisedServices(advertisementData)
        let secure = data.count == 8 || services.contains(FujiUUID.secureAdvertised)
        let modeDescription = secure ? "secure" : "legacy/unknown"

        if !seenPeripherals.contains(peripheral.identifier) {
            seenPeripherals.insert(peripheral.identifier)
            logger.log(
                "Found \(name), RSSI \(RSSI), mode \(modeDescription), " +
                "manufacturer bytes \(data.count), id \(peripheral.identifier.uuidString)"
            )
            if !services.isEmpty {
                logger.log("Advertised services: \(services.map(\.uuidString).joined(separator: ", "))")
            }
        }

        guard options.command == .pair, selectedPeripheral == nil else { return }
        selectedPeripheral = peripheral
        selectedName = name
        manufacturerData = data
        central.stopScan()
        peripheral.delegate = self
        logger.log("Connecting to \(name)...")
        central.connect(
            peripheral,
            options: [CBConnectPeripheralOptionNotifyOnDisconnectionKey: true]
        )
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        logger.log("BLE connection established. Discovering GATT services...")
        stage = .discovering
        peripheral.discoverServices(nil)
    }

    func centralManager(
        _ central: CBCentralManager,
        didFailToConnect peripheral: CBPeripheral,
        error: Error?
    ) {
        fail("Could not connect to the camera: \(error?.localizedDescription ?? "unknown error")")
    }

    func centralManager(
        _ central: CBCentralManager,
        didDisconnectPeripheral peripheral: CBPeripheral,
        error: Error?
    ) {
        guard stage != .complete else { return }
        fail("The camera disconnected: \(error?.localizedDescription ?? "no error supplied")")
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error {
            fail("Service discovery failed: \(error.localizedDescription)")
            return
        }
        guard let services = peripheral.services, !services.isEmpty else {
            fail("The camera exposed no GATT services.")
            return
        }

        logger.log("Discovered \(services.count) GATT services.")
        pendingServices = Set(services.map { $0.uuid.uuidString.lowercased() })
        for service in services {
            peripheral.discoverCharacteristics(nil, for: service)
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral,
        didDiscoverCharacteristicsFor service: CBService,
        error: Error?
    ) {
        let serviceKey = service.uuid.uuidString.lowercased()
        pendingServices.remove(serviceKey)
        if let error {
            logger.log("Characteristic discovery failed for \(service.uuid): \(error.localizedDescription)")
        } else {
            let characteristics = service.characteristics ?? []
            logger.log("Service \(service.uuid): \(characteristics.count) characteristics")
            for characteristic in characteristics {
                discoveredCharacteristics[key(characteristic.uuid)] = characteristic
                logger.log(
                    "  Characteristic \(characteristic.uuid): " +
                    propertyDescription(characteristic.properties)
                )
            }
        }

        if pendingServices.isEmpty {
            beginPairing(peripheral)
        }
    }

    private func beginPairing(_ peripheral: CBPeripheral) {
        let serviceUUIDs = Set(peripheral.services?.map { key($0.uuid) } ?? [])
        if serviceUUIDs.contains(key(FujiUUID.securePairService)) {
            pairMode = .secure
            guard let status = characteristic(FujiUUID.secureStatus),
                  characteristic(FujiUUID.identifier) != nil else {
                fail("The secure pairing service is missing its status or identifier characteristic.")
                return
            }
            stage = .readingSecureStatus
            logger.log("Secure pairing selected.")
            logger.log("macOS can now show a Bluetooth numeric-confirmation prompt. Confirm the same number on the Mac and camera.")
            peripheral.readValue(for: status)
        } else if serviceUUIDs.contains(key(FujiUUID.legacyPairService)) {
            pairMode = .legacy
            guard manufacturerData.count >= 7,
                  let pair = characteristic(FujiUUID.legacyPair),
                  characteristic(FujiUUID.identifier) != nil else {
                fail("The legacy pairing service is missing its token or pairing characteristics.")
                return
            }
            let token = manufacturerData.subdata(in: 3..<7)
            stage = .writingLegacyToken
            logger.log("Legacy token pairing selected.")
            peripheral.writeValue(token, for: pair, type: .withResponse)
        } else {
            let exposed = peripheral.services?.map { $0.uuid.uuidString }.joined(separator: ", ") ?? "none"
            fail("No supported Fuji pairing service was found. Exposed services: \(exposed)")
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral,
        didUpdateValueFor characteristic: CBCharacteristic,
        error: Error?
    ) {
        if let error {
            fail("Read from \(characteristic.uuid) failed: \(error.localizedDescription)")
            return
        }

        if stage == .readingSecureStatus,
           characteristic.uuid == FujiUUID.secureStatus {
            guard let value = characteristic.value, value.count == 4 else {
                fail("The secure status value was not four bytes.")
                return
            }
            var acknowledgement = [UInt8](value)
            acknowledgement[3] = 0x20
            stage = .writingSecureStatus
            logger.log("The encrypted status read succeeded. Sending the Fuji pairing acknowledgement...")
            peripheral.writeValue(Data(acknowledgement), for: characteristic, type: .withResponse)
        } else if stage == .subscribing || stage == .waitingForCamera {
            let bytes = [UInt8](characteristic.value ?? Data())
            let payload = bytes.isEmpty
                ? "<empty>"
                : bytes.map { String(format: "%02x", $0) }.joined(separator: " ")
            logger.log("Notification from \(characteristic.uuid): \(payload)")

            if characteristic.uuid == FujiUUID.notification1,
               bytes.count >= 2, bytes[0] == 0x02, bytes[1] == 0x00 {
                cameraConfirmedSession = true
                logger.log("The camera sent the configured response used by the reference implementation (02 00).")
                completePairingIfReady()
            } else if pairMode == .secure,
                      characteristic.uuid == FujiUUID.geotagUpdate,
                      bytes.count >= 2, bytes[0] == 0x01, bytes[1] == 0x00 {
                geotagUpdateRequests += 1
                logger.log("Fuji geotag-update request \(geotagUpdateRequests) observed.")
                if geotagUpdateRequests >= 2 {
                    cameraConfirmedSession = true
                    logger.log("Repeated geotag-update requests confirm an active Fuji app session.")
                }
                completePairingIfReady()
            }
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral,
        didWriteValueFor characteristic: CBCharacteristic,
        error: Error?
    ) {
        if let error {
            fail("Write to \(characteristic.uuid) failed: \(error.localizedDescription)")
            return
        }

        switch stage {
        case .writingSecureStatus, .writingLegacyToken:
            guard let identifier = self.characteristic(FujiUUID.identifier) else {
                fail("The Fuji identifier characteristic disappeared.")
                return
            }
            stage = .writingIdentifier
            logger.log("Pairing acknowledgement accepted. Identifying as '\(options.clientName)'...")
            peripheral.writeValue(Data(options.clientName.utf8), for: identifier, type: .withResponse)
        case .writingIdentifier:
            logger.log("Client name accepted. Enabling Fuji notification channels...")
            beginSubscriptions(peripheral)
        default:
            break
        }
    }

    private func beginSubscriptions(_ peripheral: CBPeripheral) {
        let targetUUIDs: [CBUUID]
        if pairMode == .secure {
            targetUUIDs = [
                FujiUUID.indication1,
                FujiUUID.indication2,
                FujiUUID.notification1,
                FujiUUID.geotagUpdate,
                FujiUUID.notification3,
                FujiUUID.ssid,
                FujiUUID.notification5,
                FujiUUID.notification6,
                FujiUUID.notification7,
                FujiUUID.notification8,
                FujiUUID.notification9,
                FujiUUID.notification10,
                FujiUUID.geotagSyncInterval,
            ]
        } else {
            targetUUIDs = [
                FujiUUID.indication1,
                FujiUUID.indication2,
                FujiUUID.notification1,
                FujiUUID.indication3,
            ]
        }

        stage = .subscribing
        for uuid in targetUUIDs {
            guard let characteristic = characteristic(uuid) else {
                logger.log("Warning: notification characteristic \(uuid) is not present.")
                continue
            }
            guard characteristic.properties.contains(.notify) ||
                    characteristic.properties.contains(.indicate) else {
                logger.log("Warning: characteristic \(uuid) cannot notify or indicate.")
                continue
            }
            pendingSubscriptions.insert(key(uuid))
            peripheral.setNotifyValue(true, for: characteristic)
        }

        if pendingSubscriptions.isEmpty {
            waitForCameraConfirmation()
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral,
        didUpdateNotificationStateFor characteristic: CBCharacteristic,
        error: Error?
    ) {
        pendingSubscriptions.remove(key(characteristic.uuid))
        if let error {
            logger.log("Warning: could not subscribe to \(characteristic.uuid): \(error.localizedDescription)")
        } else {
            logger.log("Subscribed to \(characteristic.uuid).")
        }

        if stage == .subscribing, pendingSubscriptions.isEmpty {
            waitForCameraConfirmation()
        }
    }

    private func waitForCameraConfirmation() {
        guard stage == .subscribing else { return }
        stage = .waitingForCamera
        logger.log(
            "The Bluetooth bond and Fuji client-name writes succeeded. " +
            "Waiting up to \(Int(options.holdAfterPairing)) seconds for confirmed camera app-session activity..."
        )
        completePairingIfReady()
        Timer.scheduledTimer(withTimeInterval: options.holdAfterPairing, repeats: false) {
            [weak self] _ in
            guard let self, self.stage == .waitingForCamera else { return }
            self.fail(
                "The camera did not confirm an active Fuji app session before the wait expired. " +
                "The Bluetooth bond exists, but app registration is not proven."
            )
        }
    }

    private func completePairingIfReady() {
        guard cameraConfirmedSession,
              pendingSubscriptions.isEmpty,
              stage == .subscribing || stage == .waitingForCamera else { return }
        completePairing()
    }

    private func completePairing() {
        guard cameraConfirmedSession,
              let peripheral = selectedPeripheral, let pairMode else {
            fail("Pairing completed without a saved peripheral or mode.")
            return
        }
        stage = .complete
        savePairing(peripheral: peripheral, mode: pairMode)
        logger.log("Bluetooth pairing exchange completed successfully.")
        logger.log("Saved reconnect state to .fuji-bt-state.json.")
        finish(status: 0)
    }

    private func savePairing(peripheral: CBPeripheral, mode: PairMode) {
        let formatter = ISO8601DateFormatter()
        let state = SavedPairing(
            peripheralIdentifier: peripheral.identifier.uuidString,
            cameraName: selectedName,
            mode: mode,
            manufacturerDataHex: manufacturerData.map { String(format: "%02x", $0) }.joined(),
            clientName: options.clientName,
            pairedAt: formatter.string(from: Date())
        )
        guard let data = try? JSONEncoder().encode(state) else {
            logger.log("Warning: could not encode reconnect state.")
            return
        }
        do {
            try data.write(to: URL(fileURLWithPath: ".fuji-bt-state.json"), options: .atomic)
            chmod(".fuji-bt-state.json", S_IRUSR | S_IWUSR)
        } catch {
            logger.log("Warning: could not save reconnect state: \(error.localizedDescription)")
        }
    }

    private func advertisedServices(_ advertisementData: [String: Any]) -> [CBUUID] {
        var services = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
        services += advertisementData[CBAdvertisementDataOverflowServiceUUIDsKey] as? [CBUUID] ?? []
        return services
    }

    private func characteristic(_ uuid: CBUUID) -> CBCharacteristic? {
        discoveredCharacteristics[key(uuid)]
    }

    private func key(_ uuid: CBUUID) -> String {
        uuid.uuidString.lowercased()
    }

    private func propertyDescription(_ properties: CBCharacteristicProperties) -> String {
        var names: [String] = []
        if properties.contains(.read) { names.append("read") }
        if properties.contains(.write) { names.append("write") }
        if properties.contains(.writeWithoutResponse) { names.append("write-without-response") }
        if properties.contains(.notify) { names.append("notify") }
        if properties.contains(.indicate) { names.append("indicate") }
        if properties.contains(.authenticatedSignedWrites) { names.append("signed-write") }
        return names.isEmpty ? "properties=0x\(String(properties.rawValue, radix: 16))" : names.joined(separator: ", ")
    }

    private func fail(_ message: String) {
        logger.log("ERROR: \(message)")
        finish(status: 1)
    }

    private func finish(status: Int32) {
        timeoutTimer?.invalidate()
        central.stopScan()
        if let selectedPeripheral, selectedPeripheral.state == .connected {
            central.cancelPeripheralConnection(selectedPeripheral)
        }
        logger.finish(status: status)
        exit(status)
    }
}

let commandLine = CommandLine.arguments
if commandLine.contains("--help") || commandLine.contains("-h") {
    printUsage()
    exit(0)
}

do {
    let options = try Options.parse(Array(commandLine.dropFirst()))
    let logger = AttemptLogger(commandLine: commandLine)
    logger.log("Mode: \(options.command.rawValue); timeout: \(Int(options.timeout)) seconds")
    if let nameFilter = options.nameFilter {
        logger.log("Camera name filter: \(nameFilter)")
    }
    let probe = FujiBluetoothProbe(options: options, logger: logger)
    withExtendedLifetime(probe) {
        RunLoop.main.run()
    }
} catch ProbeError.usage(let message) {
    fputs("Error: \(message)\n", stderr)
    printUsage()
    exit(2)
}
