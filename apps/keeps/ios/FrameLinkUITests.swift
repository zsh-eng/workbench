import XCTest

// Run on the seeded simulator. Seed at least 70 JPEGs for the scrolling test.
final class FrameLinkUITests: XCTestCase {
    @MainActor func testViewportAndPicks() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let frames = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'frame-'"))
        let first = frames.element(boundBy: 0)
        XCTAssertTrue(first.waitForExistence(timeout: 8))
        let original = first.identifier
        let firstPhoto = app.buttons[original]
        let badge = app.buttons[original.replacingOccurrences(of: "frame-", with: "pick-")]
        badge.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.waitForExistence(timeout: 4))
        grid.swipeUp(velocity: .fast)
        grid.swipeUp(velocity: .fast)
        XCTAssertFalse(firstPhoto.isHittable)
        XCTAssertLessThan(frames.count, 70, "The grid must stay bounded after a jump")
        let visible = frames.allElementsBoundByIndex.filter { $0.isHittable }
        XCTAssertGreaterThan(visible.count, 2)
        let target = visible[1].identifier
        app.buttons["showPicks"].tap()
        XCTAssertTrue(firstPhoto.waitForExistence(timeout: 4))
        XCTAssertTrue(firstPhoto.isHittable)
        app.buttons["showPicks"].tap()
        XCTAssertTrue(app.buttons[target].waitForExistence(timeout: 4))
        XCTAssertTrue(app.buttons[target].isHittable)
        app.buttons[target].tap()
        XCTAssertTrue(app.buttons["closeViewer"].waitForExistence(timeout: 5))
        app.buttons["closeViewer"].tap()
        XCTAssertTrue(app.buttons["showPicks"].waitForExistence(timeout: 4))
        #else
        throw XCTSkip("Offline simulator only")
        #endif
    }

    @MainActor func testManualWiFiRoundTrip() throws {
        #if targetEnvironment(simulator)
        let app = XCUIApplication()
        app.launchArguments = ["--review-wifi"]
        app.launch()
        let confirm = app.buttons["confirmWiFi"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["joinSSID"].exists)
        app.buttons["Show password"].tap()
        XCTAssertTrue(app.staticTexts["example-only"].exists)
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["example-only"].exists)
        confirm.tap()
        XCTAssertTrue(app.buttons["Select"].waitForExistence(timeout: 5))
        XCTAssertFalse(confirm.exists)
        #else
        throw XCTSkip("Offline simulator only")
        #endif
    }

    @MainActor func testSkipSetup() throws {
        #if targetEnvironment(simulator)
        let app = XCUIApplication()
        app.launchArguments = ["--review-setup"]
        app.launch()
        let skip = app.buttons["browseCache"]
        XCTAssertTrue(skip.waitForExistence(timeout: 8))
        let control = app.buttons["cameraControl"]
        XCTAssertTrue(control.waitForExistence(timeout: 7))
        app.buttons["setupContinue"].tap()
        XCTAssertEqual(control.label, "MENU/OK")
        app.buttons["guideBack"].tap()
        XCTAssertEqual(control.label, "DISP/BACK")
        skip.tap()
        XCTAssertTrue(app.buttons["Select"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["setupContinue"].exists)
        #else
        throw XCTSkip("Offline simulator only")
        #endif
    }

    @MainActor func testWalkthrough() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--review-setup"]
        app.launch()

        func tap(_ id: String) {
            let button = app.buttons[id]
            if !button.exists { XCTAssertTrue(button.waitForExistence(timeout: 5), "Missing \(id)") }
            button.tap()
        }
        func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
            app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
        }
        XCTAssertTrue(app.buttons["setupContinue"].waitForExistence(timeout: 8))
        let camera = app.buttons["cameraModel"]
        let control = app.buttons["cameraControl"]
        XCTAssertTrue(control.waitForExistence(timeout: 7))
        XCTAssertEqual(control.label, "DISP/BACK")
        let left = camera.coordinate(withNormalizedOffset: CGVector(dx: 0.18, dy: 0.46))
        left.press(forDuration: 0.12, thenDragTo: left.withOffset(CGVector(dx: 145, dy: 0)),
                   withVelocity: .slow, thenHoldForDuration: 0.3)
        Thread.sleep(forTimeInterval: 0.8)
        XCTAssertFalse(control.exists)
        camera.tap()
        XCTAssertTrue(control.waitForExistence(timeout: 4))
        tap("cameraControl")
        XCTAssertEqual(control.label, "MENU/OK")
        Thread.sleep(forTimeInterval: 1.2)
        tap("cameraControl")
        XCTAssertTrue(app.buttons["setupContinue"].exists)
        Thread.sleep(forTimeInterval: 1.2)
        tap("cameraControl")
        XCTAssertEqual(app.buttons["setupContinue"].label, "Preview pairing")
        XCTAssertFalse(control.exists)
        Thread.sleep(forTimeInterval: 0.8)
        tap("setupContinue")
        let viewPhotos = app.buttons.matching(NSPredicate(format: "identifier == 'setupContinue' AND label CONTAINS 'View photos'")).firstMatch
        XCTAssertTrue(viewPhotos.waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 0.8)
        viewPhotos.tap()
        Thread.sleep(forTimeInterval: 1)
        let tiles = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'frame-'"))
        XCTAssertTrue(tiles.element(boundBy: 4).waitForExistence(timeout: 5))
        tiles.element(boundBy: 3).tap()
        XCTAssertTrue(app.buttons["editPhoto"].waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 0.8)
        point(0.5, 0.5).doubleTap()
        Thread.sleep(forTimeInterval: 0.7)
        point(0.5, 0.5).doubleTap()
        Thread.sleep(forTimeInterval: 0.6)
        point(0.8, 0.5).press(forDuration: 0.1, thenDragTo: point(0.16, 0.5))
        Thread.sleep(forTimeInterval: 0.8)
        tap("editPhoto")
        tap("turnRight")
        Thread.sleep(forTimeInterval: 0.6)
        tap("4:5")
        let ruler = app.descendants(matching: .any)["ruler"].firstMatch
        XCTAssertTrue(ruler.waitForExistence(timeout: 3))
        let middle = ruler.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.2, thenDragTo: middle.withOffset(CGVector(dx: 25, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.4)
        Thread.sleep(forTimeInterval: 0.5)
        point(0.93, 0.20).press(forDuration: 0.1, thenDragTo: point(0.77, 0.3), withVelocity: .slow, thenHoldForDuration: 0.35)
        Thread.sleep(forTimeInterval: 0.5)
        point(0.45, 0.43).press(forDuration: 0.15, thenDragTo: point(0.53, 0.47), withVelocity: .slow, thenHoldForDuration: 0.25)
        Thread.sleep(forTimeInterval: 0.6)
        tap("saveCrop")
        XCTAssertTrue(app.staticTexts["Edited preview"].waitForExistence(timeout: 4))
        tap("pickPhoto")
        point(0.5, 0.42).press(forDuration: 0.05, thenDragTo: point(0.5, 0.84))
        XCTAssertTrue(app.buttons["showPicks"].waitForExistence(timeout: 4))
        let badges = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pick-'"))
        badges.element(boundBy: 0).tap()
        Thread.sleep(forTimeInterval: 0.6)
        tap("showPicks")
        XCTAssertTrue(app.buttons["sharePreviews"].exists)
        Thread.sleep(forTimeInterval: 2)
        tap("sharePreviews")
        Thread.sleep(forTimeInterval: 2)
        #else
        throw XCTSkip("Offline simulator only")
        #endif
    }
}
