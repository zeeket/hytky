import XCTest

// Run only on the disposable iPhone created by tests/scripts/safari-icon.ts.
@MainActor
final class IconQA: XCTestCase {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")

    private func showTabs() {
        let tabs = safari.buttons["Tabs"].firstMatch
        XCTAssertTrue(tabs.waitForExistence(timeout: 10))
        tabs.tap()
        sleep(1)
        if safari.staticTexts["Quickly Access All Tabs"].exists {
            // Dismiss the first-run tip above the tab on the iPhone 16.
            tap(0.88, 0.176)
            sleep(1)
        }
    }

    private func tap(_ x: CGFloat, _ y: CGFloat) {
        safari.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
    }

    func testShowTabs() {
        safari.activate()
        showTabs()
    }

    func testNewTab() throws {
        let url = try XCTUnwrap(ProcessInfo.processInfo.environment["HYTKY_TEST_URL"])
        safari.activate()
        // Close the single tab. Safari presents a fresh regular Start Page.
        tap(0.79, 0.158)
        let address = safari.textFields.firstMatch
        XCTAssertTrue(address.waitForExistence(timeout: 5))
        address.tap()
        address.typeText(url + "\n")
        XCTAssertTrue(safari.webViews.links["Fi"].firstMatch.waitForExistence(timeout: 20))
        // Let icon selection and any post-load history changes finish.
        sleep(2)
        showTabs()
    }
}
