import XCTest

/// Every main screen of Vaani, in sample mode (`-demo`: no account, no network), at the default text size
/// and at the largest accessibility size (AX5). Each screen's key controls must be on screen and reachable
/// (scrolling if the screen scrolls), and a screenshot of each screen is attached to the result.
///
/// These guard the HIG fixes: no capped Dynamic Type, nothing pushed off screen or under the tab bar,
/// every primary action reachable at AX5.
///
/// `scripts/hig-screenshots.sh` also runs `testConfiguredScreenshots` for other configurations
/// (Light and Dark, each with and without Increase Contrast; right to left; Bold Text) and saves the images as files.
final class MainScreensTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = true
    }

    /// Default text size.
    func testMainScreensDefaultSize() throws {
        try walk(config: "default", arguments: [])
    }

    /// The largest accessibility text size.
    func testMainScreensAX5() throws {
        try walk(config: "ax5", arguments: Self.ax5)
    }

    /// Only when the screenshot script asks (`SHOT_CONFIG`): light, light-contrast, dark, dark-contrast, rtl or bold.
    /// Appearance and Increase Contrast are device settings: the script sets them with `simctl ui`.
    func testConfiguredScreenshots() throws {
        guard let config = ProcessInfo.processInfo.environment["SHOT_CONFIG"], !config.isEmpty else {
            throw XCTSkip("Run by scripts/hig-screenshots.sh")
        }
        try walk(config: config, arguments: Self.arguments(for: config))
    }

    /// December 1 to January 6: Settings › Holidays › Snowfall turns the snow off and on.
    /// (The walk launches with -noSnow so the app can go idle; the switch is there all the same.)
    func testSnowfallSwitch() throws {
        let day = Calendar.current.dateComponents([.month, .day], from: .now)
        try XCTSkipUnless(day.month == 12 || (day.month == 1 && (day.day ?? 32) <= 6), "Snowfall shows only from December 1 to January 6")
        config = "snow"
        let app = launch([])
        tab(app, "Settings")
        let toggle = app.switches["snow-toggle"]
        expectReachable(app, toggle, "Settings › Snowfall")
        let before = toggle.value as? String
        toggle.switches.firstMatch.tap()
        expect(toggle.value as? String != before, "Snowfall switch changes when tapped")
        toggle.switches.firstMatch.tap()
        expect(toggle.value as? String == before, "Snowfall switch changes back")
    }

    /// The appearance changing while the app is open (Control Center, or Auto at sunset): every main
    /// screen redraws with its controls in place, and a sheet that's open stays open with its content.
    func testAppearanceChangesWhileOpen() throws {
        config = "switch"
        let start = XCUIDevice.shared.appearance
        defer { XCUIDevice.shared.appearance = start }
        XCUIDevice.shared.appearance = .light
        let app = launch([])

        let checks: [(tab: String, element: XCUIElement, what: String, scrolls: Bool)] = [
            ("Today", app.buttons["call-time"], "Today › call time", true),
            // Talk doesn't scroll: no swiping there, as in the walk.
            ("Talk", app.buttons["Tap to Talk"], "Talk › Tap to Talk", false),
            ("Settings", app.buttons["sound-row"], "Settings › Sound", true),
        ]
        for appearance in [XCUIDevice.Appearance.dark, .light, .dark] {
            XCUIDevice.shared.appearance = appearance
            sleep(1)
            for c in checks {
                tab(app, c.tab)
                if c.scrolls { scrollToTop(app) }
                expectReachable(app, c.element, "\(c.what) after switching to \(appearance == .dark ? "Dark" : "Light")")
            }
        }
        shot(app, "switch-settings")

        // A sheet open while the appearance changes keeps its content (its background is set from an
        // empty view, so the sheet itself isn't rebuilt).
        tab(app, "Today")
        scrollToTop(app)
        if reach(app, app.buttons["call-time"]) {
            app.buttons["call-time"].tap()
            expect(app.buttons["Cancel"].waitForExistence(timeout: 5), "Call Time › Cancel")
            XCUIDevice.shared.appearance = .light
            sleep(1)
            XCUIDevice.shared.appearance = .dark
            sleep(1)
            expect(app.buttons["Cancel"].exists && app.buttons["Save"].exists, "Call Time sheet still open after switching")
            shot(app, "switch-sheet")
            tapIfThere(app.buttons["Cancel"])
        }
        app.terminate()
    }

    // MARK: Configurations

    static let ax5 = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]

    static func arguments(for config: String) -> [String] {
        switch config {
        case "ax5": ax5
        // The right-to-left pseudolanguage: English text, mirrored layout.
        case "rtl": ["-AppleTextDirection", "YES", "-NSForceRightToLeftWritingDirection", "YES"]
        case "bold": ["-boldText", "YES"]
        // Light, Dark and Increase Contrast are device settings: the script sets them with `simctl ui`.
        default: []
        }
    }

    // MARK: The walk

    private var config = "default"

    private func launch(_ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-noSnow", "-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-vaani.introSeen", "YES"] + extra
        app.launch()
        // The tabs, unless the intro was asked for: an intro left over from an earlier launch is skipped.
        if !extra.contains("intro"), app.buttons["Skip"].waitForExistence(timeout: 2) {
            tapIfThere(app.buttons["Skip"])
        }
        return app
    }

    private func walk(config: String, arguments: [String]) throws {
        self.config = config

        // The tabs.
        var app = launch(arguments)
        tab(app, "Today")
        expectReachable(app, app.buttons["call-time"], "Today › call time")
        expectReachable(app, app.buttons["Test Call"], "Today › Test Call")
        expectReachable(app, app.buttons["Hear Today's Briefing Now"], "Today › Hear Today's Briefing Now")
        shot(app, "today")

        scrollToTop(app)
        if reach(app, app.buttons["call-time"]) {
            app.buttons["call-time"].tap()
            expect(app.buttons["Cancel"].waitForExistence(timeout: 5), "Call Time › Cancel")
            expect(app.buttons["Save"].exists, "Call Time › Save")
            shot(app, "today-call-time")
            tapIfThere(app.buttons["Cancel"])
        }

        tab(app, "Briefings")
        expect(app.navigationBars["Briefings"].waitForExistence(timeout: 5) || app.staticTexts["Briefings"].exists, "Briefings › title")
        shot(app, "briefings")
        let row = app.buttons["briefing-row"].firstMatch
        if reach(app, row) {
            row.tap()
            shot(app, "briefing-detail")
            tapIfThere(app.navigationBars.buttons.element(boundBy: 0))
            sleep(1) // the back animation finishes before the next tap
        }

        tab(app, "Talk")
        expectReachable(app, app.buttons["Tap to Talk"], "Talk › Tap to Talk")
        expectReachable(app, app.buttons["Tap to Chat"], "Talk › Tap to Chat")
        shot(app, "talk")

        if reach(app, app.buttons["Tap to Chat"]) {
            app.buttons["Tap to Chat"].tap()
            let field = app.textFields["Message"].exists ? app.textFields["Message"] : app.textViews["Message"]
            expect(field.waitForExistence(timeout: 5), "Chat › message field")
            expect(app.tabBars.firstMatch.exists, "Chat › tab bar stays visible")
            shot(app, "chat")
            tapIfThere(app.navigationBars.buttons.element(boundBy: 0))
            sleep(1) // the back animation finishes before the next tap
        }

        tab(app, "People")
        shot(app, "people")

        tab(app, "Settings")
        expectReachable(app, app.buttons["sound-row"], "Settings › Sound")
        shot(app, "settings")
        expectReachable(app, app.buttons["Unpair This iPhone"], "Settings › Unpair This iPhone")
        expectReachable(app, app.buttons["about-row"], "Settings › About Vaani")
        shot(app, "settings-bottom")

        scrollToTop(app)
        if reach(app, app.buttons["sound-row"]) {
            app.buttons["sound-row"].tap()
            shot(app, "settings-sound")
            tapIfThere(app.navigationBars.buttons.element(boundBy: 0))
            sleep(1) // the back animation finishes before the next tap
        }
        if reach(app, app.buttons["briefing-options-row"]) {
            app.buttons["briefing-options-row"].tap()
            shot(app, "settings-briefing-options")
            tapIfThere(app.navigationBars.buttons.element(boundBy: 0))
            sleep(1) // the back animation finishes before the next tap
        }
        if reach(app, app.buttons["voice-row"]) {
            app.buttons["voice-row"].tap()
            // The sheet takes longer to settle at AX5: its title also proves it opened.
            expect(app.buttons["Done"].waitForExistence(timeout: 10) || app.navigationBars["Voice"].exists, "Voice › opens")
            shot(app, "settings-voice")
            tapIfThere(app.buttons["Done"])
        }
        if reach(app, app.buttons["about-row"]) {
            app.buttons["about-row"].tap()
            expectReachable(app, app.buttons["Show the Introduction"], "About › Show the Introduction")
            shot(app, "about")
        }
        app.terminate()

        // The intro.
        app = launch(arguments + ["-screen", "intro"])
        expect(app.buttons["Next"].waitForExistence(timeout: 8), "Intro › Next")
        shot(app, "intro")
        app.terminate()

        // The call: ringing, then live.
        app = launch(arguments + ["-screen", "call"])
        expect(app.buttons["Answer"].waitForExistence(timeout: 8), "Call › Answer")
        expect(app.buttons["Decline"].exists, "Call › Decline")
        shot(app, "call-ringing")
        app.terminate()

        app = launch(arguments + ["-screen", "live"])
        sleep(3)
        shot(app, "call-live")
        // End the call first: quitting mid-call (audio playing) can leave the test runner waiting.
        reach(app, app.buttons["End"])
        tapIfThere(app.buttons["End"])
        sleep(1)
        app.terminate()
    }

    // MARK: Helpers

    private func tab(_ app: XCUIApplication, _ name: String) {
        let button = app.tabBars.buttons[name]
        if button.waitForExistence(timeout: 8) {
            button.tap()
        } else {
            // iOS 26 tab bars can expose their items as plain buttons.
            app.buttons[name].firstMatch.tap()
        }
        sleep(1)
    }

    /// Scrolls (if it must) until the element is on screen and can be tapped.
    /// Lists create rows lazily: an element further down doesn't exist until it's scrolled near.
    @discardableResult
    private func reach(_ app: XCUIApplication, _ element: XCUIElement) -> Bool {
        _ = element.waitForExistence(timeout: 3)
        var tries = 0
        while !(element.exists && element.isHittable) && tries < 15 {
            app.swipeUp(velocity: .slow)
            tries += 1
        }
        // Let the scroll come to rest: a tap during its momentum only stops the scroll.
        if tries > 0 { sleep(1) }
        return element.exists && element.isHittable
    }

    /// Taps only what's there (a missing element is already reported; the walk goes on).
    private func tapIfThere(_ element: XCUIElement) {
        if element.exists && element.isHittable { element.tap() }
    }

    private func scrollToTop(_ app: XCUIApplication) {
        for _ in 0..<12 { app.swipeDown(velocity: .fast) }
    }

    private func expectReachable(_ app: XCUIApplication, _ element: XCUIElement, _ what: String) {
        expect(reach(app, element), "\(what) is reachable (\(config))")
        if element.exists {
            let window = app.windows.firstMatch.frame
            expect(window.contains(element.frame) || window.intersects(element.frame), "\(what) lies on screen (\(config))")
        }
    }

    private func expect(_ condition: Bool, _ what: String) {
        XCTAssertTrue(condition, "\(what) (\(config))")
    }

    /// Attaches the screenshot, and saves it as `<SHOT_DIR>/<screen>/<config>.png` when the script set a folder.
    private func shot(_ app: XCUIApplication, _ screen: String) {
        sleep(1)
        let image = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: image)
        attachment.name = "\(screen)-\(config)"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["SHOT_DIR"], !dir.isEmpty {
            let folder = URL(fileURLWithPath: dir).appendingPathComponent(screen)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try? image.pngRepresentation.write(to: folder.appendingPathComponent("\(config).png"))
        }
    }
}
