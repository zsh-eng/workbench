import CoreBluetooth

enum FujiUUID {
    static let secureAdvertised = CBUUID(string: "a9d2b304-e8d6-4902-8336-352b772d7597")
    static let securePairService = CBUUID(string: "123d8f06-62a1-4935-9322-833c531ee225")
    static let secureStatus = CBUUID(string: "f557d96b-8284-4667-8793-b971c1deca2a")
    static let legacyPairService = CBUUID(string: "91f1de68-dff6-466e-8b65-ff13b0f16fb8")
    static let legacyPair = CBUUID(string: "aba356eb-9633-4e60-b73f-f52516dbd671")
    static let identifier = CBUUID(string: "85b9163e-62d1-49ff-a6f5-054b4630d4a1")

    static let configService = CBUUID(string: "4c0020fe-f3b6-40de-acc9-77d129067b14")
    static let stateErrorDetails = CBUUID(string: "1587b102-0b6d-4b63-9226-66fcc6d17387")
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
    static let password = CBUUID(string: "e809256a-915c-4967-92e8-53b7d4cad213")
    static let notification5 = CBUUID(string: "75823784-fbb7-4b71-abae-cd9a34072e3c")
    static let notification7 = CBUUID(string: "aab609c4-94dd-4d89-bc60-665d5090b828")
    static let notification8 = CBUUID(string: "2a125640-706d-4dd1-b420-c0f4ab93c361")
    static let notification9 = CBUUID(string: "82a9f452-c5ce-4ef5-8203-3fc9a47f8171")
    static let notification10 = CBUUID(string: "deef7187-3f43-4364-9e22-11a8c8a15951")
    static let geotagSyncInterval = CBUUID(string: "c95d91ae-b247-4d6d-8661-7dd5d6a0f85b")

    static let shutterService = CBUUID(string: "6514eb81-4e8f-458d-aa2a-e691336cdfac")
    // XApp calls this FUNCTION_LAUNCH_REQUEST. For picture import it sends
    // FunctionLaunchRequestType.InCameraViewIng (value 3), not RemoteShooting
    // (value 4). The separate FB15... AP_LAUNCH_REQUEST characteristic is
    // exposed by the camera, but XApp 2.7.6 does not write it in this flow.
    static let functionLaunchRequest = CBUUID(string: "600655e6-3637-42f1-8fb2-44efc5c63b13")
}

#if os(iOS) || FRAME_LINK_GALLERY
import Combine
import Foundation

/// A short hint on foreground entry. An advertisement can outlive the
/// camera's power switch, so this never starts a connection or blocks one.
@MainActor
final class NearbyCamera: NSObject, ObservableObject, @preconcurrency CBCentralManagerDelegate {
    @Published private(set) var detected = false
    private var manager: CBCentralManager?
    private var target: UUID?

    func check(_ identifier: UUID?) async {
        #if !targetEnvironment(simulator)
        guard !Task.isCancelled, let identifier, CBManager.authorization == .allowedAlways else { return }
        manager?.delegate = nil
        if manager?.isScanning == true { manager?.stopScan() }
        detected = false
        target = identifier
        let central = CBCentralManager(delegate: self, queue: nil,
                                      options: [CBCentralManagerOptionShowPowerAlertKey: false])
        manager = central
        do {
            try await Task.sleep(nanoseconds: 3_000_000_000)
            guard manager === central else { return }
            central.delegate = nil
            if central.isScanning { central.stopScan() }
            if detected { try await Task.sleep(nanoseconds: 12_000_000_000) }
        } catch {}
        guard manager === central else { return }
        central.delegate = nil
        if central.isScanning { central.stopScan() }
        manager = nil
        detected = false
        #endif
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard central === manager, central.state == .poweredOn, !detected else { return }
        central.scanForPeripherals(withServices: [FujiUUID.secureAdvertised])
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi: NSNumber) {
        guard central === manager, peripheral.identifier == target else { return }
        central.stopScan()
        detected = true
    }
}
#endif
