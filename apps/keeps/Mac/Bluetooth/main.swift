import CoreBluetooth
import CoreWLAN
import Darwin
import Foundation

private enum ProbeCommand: String {
    case scan
    case pair
    case handoff
    case thumbnail
    case gallery
    case download
    case session
}

private struct Options {
    let command: ProbeCommand
    var nameFilter: String?
    var clientName = "libfuji-mac"
    var timeout: TimeInterval
    var holdAfterPairing: TimeInterval = 15
    var pairNew = false
    var joinWiFi = false
    var thumbnailHandle: UInt32 = 1
    var thumbnailOutput: String?
    var galleryOutput: String?
    var galleryLimit: UInt32 = 0
    var downloadHandles: String?
    var downloadOutput: String?
    var statePath = ".fuji-bt-state.json"

    var isAutomatedPTPWorkflow: Bool {
        command == .thumbnail || command == .gallery || command == .download || command == .session
    }

    static func parse(_ arguments: [String]) throws -> Options {
        guard let commandText = arguments.first,
              let command = ProbeCommand(rawValue: commandText) else {
            throw ProbeError.usage(
                "The first argument must be 'scan', 'pair', 'handoff', 'thumbnail', 'gallery', or 'download'."
            )
        }

        let defaultTimeout: TimeInterval
        switch command {
        case .scan: defaultTimeout = 15
        case .pair: defaultTimeout = 90
        case .handoff: defaultTimeout = 300
        case .thumbnail: defaultTimeout = 90
        case .gallery: defaultTimeout = 180
        case .download: defaultTimeout = 300
        case .session: defaultTimeout = 90
        }
        var options = Options(command: command, timeout: defaultTimeout)
        if options.isAutomatedPTPWorkflow {
            options.joinWiFi = true
        }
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
            case "--state":
                index += 1
                guard index < arguments.count, !arguments[index].isEmpty else {
                    throw ProbeError.usage("--state requires a file path.")
                }
                options.statePath = arguments[index]
            case "--hold":
                index += 1
                guard index < arguments.count,
                      let seconds = TimeInterval(arguments[index]), seconds >= 5 else {
                    throw ProbeError.usage("--hold requires at least 5 seconds.")
                }
                options.holdAfterPairing = seconds
            case "--pair-new":
                guard command == .session else { throw ProbeError.usage("--pair-new requires session.") }
                options.pairNew = true
            case "--join":
                guard command == .handoff else {
                    throw ProbeError.usage("--join is only valid with 'handoff'.")
                }
                options.joinWiFi = true
            case "--handle":
                index += 1
                guard command == .thumbnail,
                      index < arguments.count,
                      let handle = UInt32(arguments[index]), handle > 0 else {
                    throw ProbeError.usage("--handle requires a positive integer and is only valid with 'thumbnail'.")
                }
                options.thumbnailHandle = handle
            case "--limit":
                index += 1
                guard command == .gallery,
                      index < arguments.count,
                      let limit = UInt32(arguments[index]) else {
                    throw ProbeError.usage("--limit requires a non-negative integer and is only valid with 'gallery'.")
                }
                options.galleryLimit = limit
            default:
                guard !arguments[index].hasPrefix("-") else {
                    throw ProbeError.usage("Unknown option '\(arguments[index])'.")
                }
                switch command {
                case .thumbnail where options.thumbnailOutput == nil:
                    options.thumbnailOutput = arguments[index]
                case .gallery where options.galleryOutput == nil:
                    options.galleryOutput = arguments[index]
                case .session where options.galleryOutput == nil:
                    options.galleryOutput = arguments[index]
                case .session where options.downloadOutput == nil:
                    options.downloadOutput = arguments[index]
                case .download where options.downloadHandles == nil:
                    options.downloadHandles = arguments[index]
                case .download where options.downloadOutput == nil:
                    options.downloadOutput = arguments[index]
                default:
                    throw ProbeError.usage("Unexpected argument '\(arguments[index])'.")
                }
            }
            index += 1
        }
        if command == .thumbnail, options.thumbnailOutput == nil {
            throw ProbeError.usage("'thumbnail' requires an output path.")
        }
        if command == .gallery, options.galleryOutput == nil {
            throw ProbeError.usage("'gallery' requires an output directory.")
        }
        if command == .download {
            guard let list = options.downloadHandles,
                  !list.isEmpty,
                  list.split(separator: ",").allSatisfy({ UInt32($0).map { $0 > 0 } == true }),
                  options.downloadOutput != nil else {
                throw ProbeError.usage(
                    "'download' requires a comma-separated list of positive handles and an output directory."
                )
            }
        }
        if command == .session && (options.galleryOutput == nil || options.downloadOutput == nil) {
            throw ProbeError.usage("'session' requires cache and download directories.")
        }
        if options.pairNew {
            guard !FileManager.default.fileExists(atPath: options.statePath) else {
                throw ProbeError.usage("A pairing already exists. Reconnect with the saved camera.")
            }
            options.nameFilter = "X-T30 III"
        }
        return options
    }
}

private enum ProbeError: Error {
    case usage(String)
}

private enum MacWiFiJoinError: LocalizedError {
    case noInterface
    case networkNotFound
    case directedJoinFailed(String)

    var errorDescription: String? {
        switch self {
        case .noInterface:
            return "No macOS WiFi interface is available."
        case .networkNotFound:
            return "The camera WiFi network was not found in the scan."
        case .directedJoinFailed(let detail):
            return detail.isEmpty
                ? "The direct macOS WiFi request failed."
                : "The direct macOS WiFi request failed: \(detail)"
        }
    }
}

private func printUsage() {
    print("fuji-bt-probe scan [--name TEXT] [--timeout SECONDS]")
    print("fuji-bt-probe pair [--name TEXT] [--client-name NAME] [--timeout SECONDS] [--hold SECONDS]")
    print("fuji-bt-probe handoff [--join] [--timeout SECONDS] [--hold SECONDS]")
    print("fuji-bt-probe thumbnail OUTPUT [--handle HANDLE] [--client-name NAME] [--state PATH] [--timeout SECONDS]")
    print("fuji-bt-probe gallery OUTPUT_DIR [--limit N] [--client-name NAME] [--state PATH] [--timeout SECONDS]")
    print("fuji-bt-probe download HANDLES OUTPUT_DIR [--client-name NAME] [--state PATH] [--timeout SECONDS]")
    print("fuji-bt-probe session CACHE_DIR DOWNLOAD_DIR [--pair-new] [--state PATH] [--timeout SECONDS]")
}

private final class AttemptLogger {
    private let handle: FileHandle?
    private let startedAt = Date()
    let path: String?

    init(commandLine: [String]) {
        // The app owns a structured, credential-free trace. Standalone CLI
        // invocations keep their local diagnostic log.
        if ProcessInfo.processInfo.environment["FRAME_LINK_TRACE_ONLY"] == "1" {
            handle = nil
            path = nil
            return
        }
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
        let elapsed = Date().timeIntervalSince(startedAt)
        writeFile(String(format: "[+%.3fs] %@\n", elapsed, message))
    }

    func terminalOnly(_ message: String) {
        FileHandle.standardOutput.write(Data("\(message)\n".utf8))
    }

    func finish(status: Int32) {
        let formatter = ISO8601DateFormatter()
        writeFile("Finished: \(formatter.string(from: Date()))\n")
        writeFile("Exit status: \(status)\n")
        try? handle?.synchronize()
    }

    private func writeFile(_ text: String) {
        handle?.write(Data(text.utf8))
    }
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
    case readingSSID
    case writingWiFiRequest
    case readingWiFiPassword
    case joiningWiFi
    case waitingForWiFi
    case holdingWiFi
    case associatingReadyWiFi
    case transferringPTP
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
    private var savedPairing: SavedPairing?
    private var wifiSSID: String?
    private var wifiPassword: String?
    private var wifiReadyReceived = false
    private var launch = CameraWiFiLaunch()
    private var printedWiFiInstructions = false
    private var wifiJoinTimer: Timer?
    private var wifiJoinAttempts = 0
    private let maximumWiFiJoinAttempts = 15
    private var attemptedDirectedWiFiJoin = false
    private var readyAssociationTimer: Timer?
    private var readyAssociationAttempts = 0
    private let maximumReadyAssociationAttempts = 10
    private var bleReconnectTimer: Timer?
    private var bleReconnectAttempts = 0
    private let maximumBleReconnectAttempts = 5
    private var ptpProcess: Process?
    private var ptpRetryTimer: Timer?
    private var ptpDeadline: Date?
    private var ptpAttempt = 0
    private var finishing = false
    private var signals: [DispatchSourceSignal] = []

    private func milestone(_ event: LinkEvent) {
        if options.command == .session { logger.terminalOnly("FUJI_LINK " + event.rawValue) }
    }

    private var isHandoffWorkflow: Bool {
        options.command == .handoff || options.isAutomatedPTPWorkflow
    }

    private var activeClientName: String {
        savedPairing?.clientName ?? options.clientName
    }

    init(options: Options, logger: AttemptLogger) {
        self.options = options
        self.logger = logger
        super.init()
        for number in [SIGTERM, SIGINT] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { [weak self] in self?.finish(status: 130) }
            source.resume()
            signals.append(source)
        }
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
            guard selectedPeripheral == nil else { return }
            if isHandoffWorkflow && !options.pairNew {
                reconnectSavedCamera()
            } else {
                milestone(.scan)
                logger.log("Bluetooth is ready. Scanning for Fujifilm advertisements...")
                central.scanForPeripherals(
                    withServices: nil,
                    options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
                )
            }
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

    private func reconnectSavedCamera() {
        let stateURL = URL(fileURLWithPath: options.statePath)
        guard let data = try? Data(contentsOf: stateURL),
              let saved = try? JSONDecoder().decode(SavedPairing.self, from: data),
              let identifier = UUID(uuidString: saved.peripheralIdentifier) else {
            fail("No valid pairing state exists at \(options.statePath). Complete pairing before requesting WiFi.")
            return
        }

        let peripherals = central.retrievePeripherals(withIdentifiers: [identifier])
        guard let peripheral = peripherals.first else {
            fail(
                "macOS no longer knows the saved camera identifier. " +
                "Do not pair again unless the camera is also missing from macOS Bluetooth."
            )
            return
        }

        savedPairing = saved
        pairMode = saved.mode
        selectedPeripheral = peripheral
        selectedName = saved.cameraName
        peripheral.delegate = self
        connectSavedPeripheral(peripheral)
    }

    private func connectSavedPeripheral(_ peripheral: CBPeripheral) {
        milestone(.link)
        bleReconnectAttempts += 1
        logger.log(
            "Reconnecting to saved camera \(selectedName) " +
            "(attempt \(bleReconnectAttempts)/\(maximumBleReconnectAttempts))..."
        )
        central.connect(
            peripheral,
            options: [CBConnectPeripheralOptionNotifyOnDisconnectionKey: true]
        )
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

        guard options.command == .pair || (options.pairNew && secure), selectedPeripheral == nil else { return }
        selectedPeripheral = peripheral
        selectedName = name
        manufacturerData = data
        central.stopScan()
        peripheral.delegate = self
        milestone(.link)
        logger.log("Connecting to \(name)...")
        central.connect(
            peripheral,
            options: [CBConnectPeripheralOptionNotifyOnDisconnectionKey: true]
        )
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        milestone(.services)
        logger.log("BLE connection established. Discovering GATT services...")
        stage = .discovering
        peripheral.discoverServices(nil)
    }

    func centralManager(
        _ central: CBCentralManager,
        didFailToConnect peripheral: CBPeripheral,
        error: Error?
    ) {
        guard savedPairing != nil else {
            fail("Could not connect. Leave PAIRING open on the camera and try again.")
            return
        }
        if isHandoffWorkflow, bleReconnectAttempts < maximumBleReconnectAttempts {
            logger.log(
                "BLE reconnect failed: \(error?.localizedDescription ?? "unknown error"). " +
                "Retrying in 2 seconds."
            )
            bleReconnectTimer?.invalidate()
            bleReconnectTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) {
                [weak self, weak peripheral] _ in
                guard let self, let peripheral, self.stage == .scanning else { return }
                self.connectSavedPeripheral(peripheral)
            }
            return
        }
        fail(
            "Could not establish the saved encrypted camera connection after " +
            "\(bleReconnectAttempts) attempts: \(error?.localizedDescription ?? "unknown error"). " +
            "Wake or power-cycle the camera; do not pair it again unless the saved device was removed."
        )
    }

    func centralManager(
        _ central: CBCentralManager,
        didDisconnectPeripheral peripheral: CBPeripheral,
        error: Error?
    ) {
        guard stage != .complete else { return }
        if stage == .holdingWiFi {
            logger.log("The camera ended BLE after reporting that WiFi was ready.")
            finish(status: 0)
            return
        }
        if stage == .transferringPTP {
            logger.log("The camera ended BLE after reporting WiFi ready; continuing the PTP transfer.")
            return
        }
        if stage == .associatingReadyWiFi {
            logger.log("The camera ended BLE after reporting WiFi ready; continuing macOS WiFi association.")
            return
        }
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
            if !options.isAutomatedPTPWorkflow {
                logger.log("Service \(service.uuid): \(characteristics.count) characteristics")
            }
            for characteristic in characteristics {
                discoveredCharacteristics[key(characteristic.uuid)] = characteristic
                if !options.isAutomatedPTPWorkflow {
                    logger.log(
                        "  Characteristic \(characteristic.uuid): " +
                        propertyDescription(characteristic.properties)
                    )
                }
            }
        }

        if pendingServices.isEmpty {
            beginPairing(peripheral)
        }
    }

    private func beginPairing(_ peripheral: CBPeripheral) {
        let serviceUUIDs = Set(peripheral.services?.map { key($0.uuid) } ?? [])
        if serviceUUIDs.contains(key(FujiUUID.securePairService)) {
            if pairMode == nil { pairMode = .secure }
            guard let status = characteristic(FujiUUID.secureStatus),
                  characteristic(FujiUUID.identifier) != nil else {
                fail("The secure pairing service is missing its status or identifier characteristic.")
                return
            }
            stage = .readingSecureStatus
            if savedPairing != nil {
                milestone(.refresh)
                logger.log("Saved secure pairing selected. Refreshing the Fuji app session...")
            } else {
                logger.log("Secure pairing selected.")
                milestone(.confirm)
                logger.log("macOS can now show a Bluetooth numeric-confirmation prompt. Confirm the same number on the Mac and camera.")
            }
            peripheral.readValue(for: status)
        } else if serviceUUIDs.contains(key(FujiUUID.legacyPairService)) {
            if pairMode == nil { pairMode = .legacy }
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
        if options.command == .session, characteristic.uuid == FujiUUID.stateErrorDetails {
            // CoreBluetooth may leave the previous value in place on failure.
            let bytes = error == nil ? [UInt8](characteristic.value ?? Data()) : []
            handleLaunch(launch.detail(bytes), on: peripheral)
            return
        }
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
        } else if stage == .readingSSID,
                  characteristic.uuid == FujiUUID.ssid {
            guard let ssid = characteristicString(characteristic), !ssid.isEmpty,
                  let request = self.characteristic(FujiUUID.functionLaunchRequest),
                  let password = self.characteristic(FujiUUID.password) else {
                fail("The camera did not provide a WiFi SSID or request characteristic.")
                return
            }
            wifiSSID = ssid
            logger.log("Camera WiFi SSID: \(ssid)")
            if options.joinWiFi {
                // XApp starts the OS WiFi request before it asks the camera to
                // launch the picture-import access point.
                stage = .readingWiFiPassword
                logger.log("Reading the camera network password before requesting the macOS WiFi handover...")
                peripheral.readValue(for: password)
            } else {
                stage = .writingWiFiRequest
                logger.log(
                    "Requesting XApp picture-import mode (InCameraViewIng = 3) " +
                    "through FUNCTION_LAUNCH_REQUEST..."
                )
                peripheral.writeValue(Data([0x03, 0x00]), for: request, type: .withResponse)
            }
        } else if stage == .readingWiFiPassword,
                  characteristic.uuid == FujiUUID.password {
            guard let password = characteristicString(characteristic), !password.isEmpty else {
                fail("The camera did not provide a WiFi password.")
                return
            }
            wifiPassword = password
            logger.log("Camera WiFi password read successfully; the value is omitted from the attempt log.")
            if !options.isAutomatedPTPWorkflow {
                logger.terminalOnly("Camera WiFi password: \(password)")
            }
            if options.isAutomatedPTPWorkflow {
                milestone(.ap_start)
                stage = .joiningWiFi
                logger.log(
                    "Launching the camera AP immediately. macOS networksetup cannot queue " +
                    "a network that does not exist yet; association will run after AP-ready."
                )
                sendWiFiFunctionRequest(on: peripheral)
            } else if options.joinWiFi {
                stage = .joiningWiFi
                logger.log("Starting the macOS WiFi handover before requesting the camera AP...")
                beginMacWiFiJoin(ssid: wifiSSID ?? "", password: password) { [weak self] in
                    guard let self, let peripheral = self.selectedPeripheral else { return }
                    self.sendWiFiFunctionRequest(on: peripheral)
                }
            } else {
                stage = .waitingForWiFi
                printWiFiInstructions()
                if wifiReadyReceived {
                    holdReadyWiFiSession()
                } else {
                    logger.log("Waiting for a later WiFi-ready indication; intermediate status does not stop the session.")
                }
            }
        } else if notificationCanArriveDuringCurrentStage() {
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
            } else if isHandoffWorkflow,
                      stage == .writingWiFiRequest || stage == .waitingForWiFi ||
                      stage == .readingWiFiPassword && !options.joinWiFi || wifiReadyReceived,
                      characteristic.uuid == FujiUUID.indication1,
                      !bytes.isEmpty {
                if options.command == .session && !wifiReadyReceived {
                    handleLaunch(launch.indication(bytes), on: peripheral)
                    return
                }
                if bytes[0] == 0x00 {
                    if wifiReadyReceived {
                        logger.log("The camera reported that its WiFi access point is no longer ready.")
                    } else {
                        fail(
                            "The camera did not start its WiFi access point. " +
                            "Confirm that the camera power switch is on and the camera is in shooting mode, then retry."
                        )
                    }
                } else {
                    if !wifiReadyReceived { milestone(.ap_ready) }
                    wifiReadyReceived = true
                    logger.log("The camera reported that WiFi is ready.")
                    if stage == .waitingForWiFi {
                        holdReadyWiFiSession()
                    }
                }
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
            let clientName = savedPairing?.clientName ?? options.clientName
            stage = .writingIdentifier
            logger.log("Pairing acknowledgement accepted. Identifying as '\(clientName)'...")
            peripheral.writeValue(Data(clientName.utf8), for: identifier, type: .withResponse)
        case .writingIdentifier:
            logger.log("Client name accepted. Enabling Fuji notification channels...")
            beginSubscriptions(peripheral)
        case .writingWiFiRequest:
            guard characteristic.uuid == FujiUUID.functionLaunchRequest else {
                return
            }
            if options.joinWiFi {
                stage = .waitingForWiFi
                logger.log("WiFi function request accepted; waiting for the camera WiFi-ready indication.")
                if options.command == .session {
                    handleLaunch(launch.writeAccepted(), on: peripheral)
                } else if wifiReadyReceived {
                    holdReadyWiFiSession()
                }
                return
            }
            guard let password = self.characteristic(FujiUUID.password) else {
                fail("The Fuji WiFi request completed without a password characteristic.")
                return
            }
            stage = .readingWiFiPassword
            logger.log("WiFi request accepted. Reading the camera network password...")
            peripheral.readValue(for: password)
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
        } else if !options.isAutomatedPTPWorkflow {
            logger.log("Subscribed to \(characteristic.uuid).")
        }

        if stage == .subscribing, pendingSubscriptions.isEmpty {
            waitForCameraConfirmation()
        }
    }

    private func waitForCameraConfirmation() {
        guard stage == .subscribing else { return }
        if options.isAutomatedPTPWorkflow, savedPairing != nil {
            cameraConfirmedSession = true
            logger.log(
                "Saved pairing refresh completed. Starting WiFi handoff without waiting " +
                "for periodic geotag notifications."
            )
            beginWiFiHandoff()
            return
        }
        milestone(.register)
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
        if isHandoffWorkflow {
            if options.pairNew {
                guard let peripheral = selectedPeripheral, let pairMode,
                      savePairing(peripheral: peripheral, mode: pairMode) else {
                    fail("Cannot save the camera registration on this Mac.")
                    return
                }
                logger.log("Bluetooth pairing exchange completed successfully.")
            }
            beginWiFiHandoff()
        } else {
            completePairing()
        }
    }

    private func beginWiFiHandoff() {
        guard let peripheral = selectedPeripheral,
              let ssid = characteristic(FujiUUID.ssid),
              characteristic(FujiUUID.password) != nil,
              characteristic(FujiUUID.functionLaunchRequest) != nil else {
            fail("The camera is missing a characteristic required for WiFi handoff.")
            return
        }
        milestone(.network_read)
        stage = .readingSSID
        logger.log("Fuji app session is active. Reading the camera WiFi network name...")
        peripheral.readValue(for: ssid)
    }

    private func handleLaunch(_ action: CameraWiFiLaunch.Action, on peripheral: CBPeripheral) {
        guard !finishing, stage == .waitingForWiFi || stage == .writingWiFiRequest else { return }
        switch action {
        case .wait: break
        case .readDetail:
            milestone(.ap_rejected)
            guard let detail = characteristic(FujiUUID.stateErrorDetails), detail.properties.contains(.read) else {
                handleLaunch(launch.detail([]), on: peripheral)
                return
            }
            peripheral.readValue(for: detail)
        case .delayRetry:
            milestone(.ap_busy)
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(200)) { [weak self] in
                guard let self, !self.finishing, self.stage == .waitingForWiFi else { return }
                self.handleLaunch(self.launch.retryDue(), on: peripheral)
            }
        case .sendRetry:
            milestone(.ap_retry)
            stage = .joiningWiFi
            sendWiFiFunctionRequest(on: peripheral)
        case .join:
            milestone(.ap_ready)
            wifiReadyReceived = true
            holdReadyWiFiSession()
        case .reserved:
            milestone(.ap_reserved)
            fail("Camera Wi-Fi is reserved for another transfer. Finish it before connecting.")
        case .refused(let code):
            let reason = code.map { " (code \($0))" } ?? ""
            if code == 2 || code == 3 {
                fail("Camera still busy. Return to shooting mode and try again.")
            } else {
                fail("Camera Wi-Fi did not start\(reason). Return to shooting mode and try again.")
            }
        }
    }

    private func holdReadyWiFiSession() {
        guard stage == .waitingForWiFi, wifiSSID != nil else { return }
        if options.isAutomatedPTPWorkflow {
            stage = .associatingReadyWiFi
            readyAssociationAttempts = 0
            logger.log("WiFi handoff is ready. Confirming macOS association with the camera AP...")
            associateReadyCameraWiFi()
            return
        }
        stage = .holdingWiFi
        logger.log(
            "WiFi handoff is ready. Keeping BLE connected for " +
            "\(Int(options.holdAfterPairing)) seconds."
        )
        printWiFiInstructions()
        Timer.scheduledTimer(withTimeInterval: options.holdAfterPairing, repeats: false) {
            [weak self] _ in
            guard let self, self.stage == .holdingWiFi else { return }
            self.stage = .complete
            self.logger.log("WiFi handoff hold completed.")
            self.finish(status: 0)
        }
    }

    private func printWiFiInstructions() {
        guard !printedWiFiInstructions, let ssid = wifiSSID else { return }
        printedWiFiInstructions = true
        logger.terminalOnly("Check for and join the macOS WiFi network: \(ssid)")
        logger.terminalOnly("Keep this process running. Then run in a second terminal:")
        logger.terminalOnly("  build/libfuji-cli --probe-ip 192.168.0.1 --client-name \(activeClientName) --limit 5")
    }

    private func runPTPAttempt() {
        guard stage == .transferringPTP,
              let deadline = ptpDeadline else { return }

        if options.command == .thumbnail,
           let output = options.thumbnailOutput,
           FileManager.default.fileExists(atPath: output) {
            fail("The thumbnail output already exists: \(output)")
            return
        }
        guard Date() < deadline else {
            fail("PTP/IP did not become ready within 20 seconds of the camera WiFi-ready indication.")
            return
        }

        let ownExecutable = URL(
            fileURLWithPath: CommandLine.arguments[0],
            relativeTo: URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
        ).standardizedFileURL
        let cliURL = ownExecutable.deletingLastPathComponent().appendingPathComponent("libfuji-cli")
        guard FileManager.default.isExecutableFile(atPath: cliURL.path) else {
            fail("The PTP CLI is not executable at \(cliURL.path). Build the project first.")
            return
        }

        ptpAttempt += 1
        logger.log("PTP \(options.command.rawValue) attempt \(ptpAttempt)...")
        let process = Process()
        process.executableURL = cliURL
        var arguments = [
            "--probe-ip", "192.168.0.1",
            "--client-name", activeClientName,
        ]
        switch options.command {
        case .session:
            arguments += ["--session", options.galleryOutput ?? "", options.downloadOutput ?? ""]
        case .thumbnail:
            arguments += [
                "--thumbnail", String(options.thumbnailHandle), options.thumbnailOutput ?? "",
            ]
        case .gallery:
            arguments += [
                "--limit", String(options.galleryLimit),
                "--gallery", options.galleryOutput ?? "",
            ]
        case .download:
            arguments += [
                "--download-handles", options.downloadHandles ?? "",
                options.downloadOutput ?? "",
            ]
        default:
            fail("No PTP operation is available for \(options.command.rawValue).")
            return
        }
        process.arguments = arguments
        if options.command == .session { process.standardInput = FileHandle.standardInput }
        process.standardOutput = FileHandle.standardOutput
        process.standardError = FileHandle.standardError
        let attemptStartedAt = Date()
        process.terminationHandler = { [weak self] completed in
            DispatchQueue.main.async {
                guard let self, self.stage == .transferringPTP else { return }
                self.ptpProcess = nil
                if completed.terminationStatus == 0 {
                    self.stage = .complete
                    self.logger.log(
                        "Automated \(self.options.command.rawValue) workflow completed successfully."
                    )
                    self.finish(status: 0)
                } else if self.options.command == .thumbnail,
                          let output = self.options.thumbnailOutput,
                          FileManager.default.fileExists(atPath: output) {
                    self.fail(
                        "The PTP transfer failed after creating \(output). " +
                        "The partial file was retained for diagnosis."
                    )
                } else if self.options.command == .download,
                          Date().timeIntervalSince(attemptStartedAt) >= 2 {
                    self.fail("The selected-original download failed after PTP/IP started.")
                } else if self.options.command == .session &&
                            (completed.terminationReason != .exit || completed.terminationStatus != 75) {
                    self.fail("The camera session ended. Reconnect explicitly; commands were not replayed.")
                } else if Date() >= deadline {
                    self.fail("PTP/IP did not become ready before the retry window expired.")
                } else {
                    // Only the session path guarantees a pre-PTP failure here.
                    let delay = self.options.command == .session && self.ptpAttempt < 22 ? 0.2 : 0.5
                    self.logger.log("Waiting for PTP/IP, next attempt in \(delay) seconds.")
                    self.ptpRetryTimer?.invalidate()
                    self.ptpRetryTimer = Timer.scheduledTimer(
                        withTimeInterval: delay,
                        repeats: false
                    ) { [weak self] _ in
                        self?.runPTPAttempt()
                    }
                }
            }
        }
        do {
            ptpProcess = process
            try process.run()
            if options.command == .session {
                // The child now owns setup (45s), request, and idle deadlines.
                timeoutTimer?.invalidate()
            }
        } catch {
            ptpProcess = nil
            fail("Could not start the PTP CLI: \(error.localizedDescription)")
        }
    }

    private func associateReadyCameraWiFi() {
        guard stage == .associatingReadyWiFi,
              let ssid = wifiSSID,
              let password = wifiPassword else { return }

        milestone(.wifi_join)
        readyAssociationAttempts += 1
        let attempt = readyAssociationAttempts
        logger.log(
            "Post-ready macOS WiFi association attempt \(attempt)/" +
            "\(maximumReadyAssociationAttempts)..."
        )

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            do {
                guard let interface = CWWiFiClient.shared().interface() else {
                    throw MacWiFiJoinError.noInterface
                }
                if interface.ssid() != ssid {
                    try self.directedMacWiFiJoin(
                        interfaceName: interface.interfaceName ?? "en0",
                        ssid: ssid,
                        password: password
                    )
                }
                let associatedSSID = interface.ssid() ?? ssid
                DispatchQueue.main.async {
                    guard self.stage == .associatingReadyWiFi else { return }
                    self.logger.log("macOS is associated with camera WiFi network \(associatedSSID).")
                    self.stage = .transferringPTP
                    self.ptpDeadline = Date().addingTimeInterval(20)
                    self.logger.log("Waiting for PTP/IP and starting the requested camera operation...")
                    self.runPTPAttempt()
                }
            } catch {
                DispatchQueue.main.async { [self] in
                    guard self.stage == .associatingReadyWiFi else { return }
                    self.logger.log("Post-ready WiFi association attempt \(attempt) failed: \(error.localizedDescription)")
                    if attempt >= self.maximumReadyAssociationAttempts {
                        self.fail("macOS could not associate with the camera AP after it reported ready.")
                    } else {
                        self.readyAssociationTimer?.invalidate()
                        self.readyAssociationTimer = Timer.scheduledTimer(
                            withTimeInterval: 0.5,
                            repeats: false
                        ) { [weak self] _ in
                            self?.associateReadyCameraWiFi()
                        }
                    }
                }
            }
        }
    }

    private func beginMacWiFiJoin(ssid: String, password: String, completion: @escaping () -> Void) {
        guard !ssid.isEmpty else {
            fail("The camera returned an empty WiFi SSID.")
            return
        }
        wifiJoinAttempts = 0
        attemptedDirectedWiFiJoin = false
        attemptMacWiFiJoin(ssid: ssid, password: password, completion: completion)
    }

    private func attemptMacWiFiJoin(ssid: String, password: String, completion: @escaping () -> Void) {
        guard stage == .joiningWiFi else { return }
        wifiJoinAttempts += 1
        let attempt = wifiJoinAttempts
        logger.log("macOS WiFi join attempt \(attempt)/\(maximumWiFiJoinAttempts) for \(ssid)...")

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            do {
                guard let interface = CWWiFiClient.shared().interface() else {
                    throw MacWiFiJoinError.noInterface
                }
                if !self.attemptedDirectedWiFiJoin {
                    self.attemptedDirectedWiFiJoin = true
                    let interfaceName = interface.interfaceName ?? "en0"
                    self.logger.log("Requesting macOS to join the known camera network on \(interfaceName)...")
                    do {
                        try self.directedMacWiFiJoin(
                            interfaceName: interfaceName,
                            ssid: ssid,
                            password: password
                        )
                        self.logger.log("macOS accepted the pre-AP directed WiFi join request.")
                    } catch {
                        self.logger.log(
                            "The camera AP is not available yet; the pre-AP macOS join could not associate. " +
                            "The helper will launch the AP and repeat the join after AP-ready."
                        )
                    }
                    DispatchQueue.main.async {
                        guard self.stage == .joiningWiFi else { return }
                        self.wifiJoinTimer?.invalidate()
                        self.logger.log("Requesting the camera AP now.")
                        completion()
                    }
                    return
                }
                let networks = try interface.scanForNetworks(withName: ssid)
                guard let network = networks.max(by: { $0.rssiValue < $1.rssiValue }) else {
                    throw MacWiFiJoinError.networkNotFound
                }
                let bssid = network.bssid ?? "unknown BSSID"
                self.logger.log("Found camera AP \(ssid) at \(bssid), RSSI \(network.rssiValue) dBm. Associating...")
                try interface.associate(to: network, password: password)
                let associatedSSID = interface.ssid() ?? "unknown SSID"
                DispatchQueue.main.async {
                    guard self.stage == .joiningWiFi else { return }
                    self.wifiJoinTimer?.invalidate()
                    self.logger.log("macOS associated to WiFi network \(associatedSSID); requesting the camera AP now.")
                    completion()
                }
            } catch {
                DispatchQueue.main.async { [self] in
                    guard self.stage == .joiningWiFi else { return }
                    self.logger.log("macOS WiFi join attempt \(attempt) failed: \(error.localizedDescription)")
                    if attempt >= self.maximumWiFiJoinAttempts {
                        self.fail("macOS could not find or join the camera WiFi network.")
                    } else {
                        self.wifiJoinTimer?.invalidate()
                        self.wifiJoinTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { [weak self] _ in
                            self?.attemptMacWiFiJoin(ssid: ssid, password: password, completion: completion)
                        }
                    }
                }
            }
        }
    }

    private func directedMacWiFiJoin(interfaceName: String, ssid: String, password: String) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/networksetup")
        process.arguments = ["-setairportnetwork", interfaceName, ssid, password]
        let outputPipe = Pipe()
        let errorPipe = Pipe()
        process.standardOutput = outputPipe
        process.standardError = errorPipe
        do {
            try process.run()
        } catch {
            throw MacWiFiJoinError.directedJoinFailed(error.localizedDescription)
        }
        process.waitUntilExit()
        let standardOutput = String(
            data: outputPipe.fileHandleForReading.readDataToEndOfFile(),
            encoding: .utf8
        )?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let standardError = String(
            data: errorPipe.fileHandleForReading.readDataToEndOfFile(),
            encoding: .utf8
        )?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let detail = [standardOutput, standardError]
            .filter { !$0.isEmpty }
            .joined(separator: "; ")
        guard process.terminationStatus == 0,
              !detail.localizedCaseInsensitiveContains("could not find network") else {
            throw MacWiFiJoinError.directedJoinFailed(detail)
        }
    }

    private func sendWiFiFunctionRequest(on peripheral: CBPeripheral) {
        guard stage == .joiningWiFi,
              let request = self.characteristic(FujiUUID.functionLaunchRequest) else {
            fail("The macOS WiFi handover completed without the Fuji function request characteristic.")
            return
        }
        stage = .writingWiFiRequest
        logger.log(
            "Requesting XApp picture-import mode (InCameraViewIng = 3) " +
            "through FUNCTION_LAUNCH_REQUEST after starting the macOS WiFi handover..."
        )
        peripheral.writeValue(Data([0x03, 0x00]), for: request, type: .withResponse)
    }

    private func completePairing() {
        guard cameraConfirmedSession,
              let peripheral = selectedPeripheral, let pairMode else {
            fail("Pairing completed without a saved peripheral or mode.")
            return
        }
        stage = .complete
        guard savePairing(peripheral: peripheral, mode: pairMode) else {
            fail("Cannot save reconnect state.")
            return
        }
        logger.log("Bluetooth pairing exchange completed successfully.")
        logger.log("Saved reconnect state to \(options.statePath).")
        finish(status: 0)
    }

    private func savePairing(peripheral: CBPeripheral, mode: PairMode) -> Bool {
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
            return false
        }
        do {
            let target = URL(fileURLWithPath: options.statePath)
            if options.pairNew {
                // Publish a complete registration, never replace another camera.
                let temp = target.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
                try data.write(to: temp, options: .withoutOverwriting)
                defer { try? FileManager.default.removeItem(at: temp) }
                try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: temp.path)
                try FileManager.default.linkItem(at: temp, to: target)
            } else {
                try data.write(to: target, options: .atomic)
            }
            chmod(options.statePath, S_IRUSR | S_IWUSR)
            return true
        } catch {
            logger.log("Warning: could not save reconnect state: \(error.localizedDescription)")
            return false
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

    private func characteristicString(_ characteristic: CBCharacteristic) -> String? {
        guard let data = characteristic.value else { return nil }
        let bytes = data.prefix { $0 != 0 }
        return String(data: Data(bytes), encoding: .utf8)
    }

    private func notificationCanArriveDuringCurrentStage() -> Bool {
        switch stage {
        case .subscribing, .waitingForCamera, .writingWiFiRequest,
             .readingWiFiPassword, .joiningWiFi, .waitingForWiFi, .holdingWiFi,
             .associatingReadyWiFi, .transferringPTP:
            return true
        default:
            return false
        }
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
        guard !finishing else { return }
        finishing = true
        stage = .complete
        timeoutTimer?.invalidate()
        bleReconnectTimer?.invalidate()
        wifiJoinTimer?.invalidate()
        readyAssociationTimer?.invalidate()
        ptpRetryTimer?.invalidate()
        if let ptpProcess, ptpProcess.isRunning {
            ptpProcess.terminationHandler = nil
            ptpProcess.terminate()
            // Reap the child before exit. Escalate only this owned child if a
            // native call does not respond to SIGTERM.
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                if ptpProcess.isRunning { kill(ptpProcess.processIdentifier, SIGKILL) }
            }
            DispatchQueue.global().async {
                ptpProcess.waitUntilExit()
                DispatchQueue.main.async {
                    self.logger.finish(status: status)
                    exit(status)
                }
            }
        }
        central.stopScan()
        if let selectedPeripheral, selectedPeripheral.state == .connected {
            central.cancelPeripheralConnection(selectedPeripheral)
        }
        if ptpProcess?.isRunning != true {
            logger.finish(status: status)
            exit(status)
        }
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
