import XCTest
import UIKit

final class ReleaseUITests: XCTestCase {
  private let environment = ProcessInfo.processInfo.environment

  override func tearDownWithError() throws {
    if (testRun?.totalFailureCount ?? 0) > 0 {
      try? fixture(name.contains("testExpoGoDemo") ? "demo-failure" : "failure")
    }
    try super.tearDownWithError()
  }

  private func fixture(_ action: String) throws {
    let origin = try XCTUnwrap(environment["FixtureOrigin"])
    let url = try XCTUnwrap(URL(string: origin + "/test/" + action))
    let done = expectation(description: action)
    URLSession.shared.dataTask(with: url) { _, response, error in
      XCTAssertNil(error)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 60)
  }

  @MainActor
  @discardableResult
  private func find(_ element: XCUIElement, line: UInt = #line) -> XCUIElement {
    if !element.waitForExistence(timeout: 30) {
      let app = environment["ExpoURL"] == nil ? XCUIApplication() : XCUIApplication(bundleIdentifier: "host.exp.Exponent")
      let sender = XCUIApplication(bundleIdentifier: "org.setknowledge.ShareSource")
      print(sender.state == .runningForeground ? sender.debugDescription : app.debugDescription)
      XCTFail("Missing \(element.description)", file: #filePath, line: line)
    }
    return element
  }

  @MainActor
  func testExpoGoDemo() throws {
    guard let link = environment["ExpoURL"] else {
      throw XCTSkip("Select the Expo Go preview on an iPhone simulator to run the demo.")
    }
    continueAfterFailure = false
    let go = XCUIApplication(bundleIdentifier: "host.exp.Exponent")
    go.open(try XCTUnwrap(URL(string: link)))
    let demo = go.buttons["Explore demo workspace"]
    for _ in 0..<30 {
      if demo.waitForExistence(timeout: 2) && demo.isHittable { break }
      let onboarding = go.buttons["Continue"]
      if onboarding.exists && onboarding.isHittable { onboarding.tap() }
      else if demo.exists { go.swipeUp() }
    }
    XCTAssertTrue(find(demo).isHittable)
    demo.tap()
    func lesson(_ label: String) -> XCUIElement {
      find(go.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch)
    }
    lesson("Start lesson 1").tap()
    find(go.buttons["Close"]).tap()
    lesson("Start lesson 1").tap()
    find(go.buttons["Complete demo lesson"]).tap()
    lesson("Continue to lesson 2").tap()
    find(go.buttons["Complete demo lesson"]).tap()
    find(go.staticTexts["2 lessons completed"])
    try fixture("demo")

    find(go.buttons["Create"]).tap()
    find(go.textViews["Title"]).tap()
    go.textViews["Title"].typeText("Boat house")
    find(go.textViews["Page content"]).tap()
    go.textViews["Page content"].typeText("Return both maps.")
    find(go.buttons["Save page"]).tap()
    find(go.staticTexts["Saved to Library."])
    find(go.buttons["Activity"]).tap()
    find(go.buttons.matching(NSPredicate(format: "label CONTAINS 'Boat house'")).firstMatch).tap()
    find(go.staticTexts["Return both maps."])
    try fixture("demo-page")
  }

  @MainActor
  private func checkShares(into app: XCUIApplication) throws {
    let source = XCUIApplication(bundleIdentifier: "org.setknowledge.ShareSource")
    func send(_ action: String) {
      find(source.buttons[action]).tap()
      let sheet = source.descendants(matching: .any)
      let destination = sheet.matching(NSPredicate(format: "label == 'SET'")).firstMatch
      if !destination.waitForExistence(timeout: 6) {
        find(sheet.matching(NSPredicate(format: "label == 'More'")).firstMatch).tap()
      }
      find(destination).tap()
      find(source.alerts["Ready in SET"].buttons["Done"]).tap()
    }

    source.launch()
    defer { source.terminate() }
    send("Share a note")
    app.launch()
    let note = "Bring the paper maps."
    find(app.textViews.matching(NSPredicate(format: "value == %@", note)).firstMatch)
    source.activate()
    send("Share a link")
    app.activate()
    let both = note + "\n\nhttps://maps.example.test/route"
    find(app.textViews.matching(NSPredicate(format: "value == %@", both)).firstMatch)
    XCTAssertEqual(find(app.textViews["Title"]).value as? String, note)
    try fixture("shared")
    app.terminate()
  }

  @MainActor
  func testWorkspace() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    let origin = try XCTUnwrap(environment["FixtureOrigin"])
    @discardableResult
    func button(_ label: String) -> XCUIElement {
      find(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch)
    }
    func type(_ element: XCUIElement, _ value: String) {
      find(element).tap()
      element.typeText(value)
    }
    func tab(_ name: String) {
      find(app.buttons[name]).tap()
    }

    app.launch()
    button("Use dashboard code").tap()
    find(app.textFields["Eight-digit code"])
    let pair = button(UIDevice.current.userInterfaceIdiom == .pad ? "Pair this iPad" : "Pair this iPhone")
    XCTAssertFalse(pair.isEnabled)
    try fixture("pairing")
    button("Cancel").tap()
    button("Sign in with password").tap()
    type(app.textFields["Server address"], origin)
    type(app.textFields["Email"], "reader@example.test")
    type(app.secureTextFields["Password"], "example")
    find(app.buttons["Sign in"]).tap()

    button("Open lesson 1").tap()
    button("Mark complete")
    button("Close").tap()
    button("Open lesson 1").tap()
    button("Mark complete").tap()
    find(app.staticTexts["This lesson changed. Reopen the assignment to read the latest version."])
    button("Close").tap()
    button("Open lesson 1").tap()
    find(app.staticTexts["Stack the new maps by the door."])
    button("Mark complete").tap()
    button("Open lesson 2").tap()
    button("Mark complete")
    try fixture("lesson")
    button("Close").tap()

    tab("Create")
    type(app.textViews["Title"], "Pier notes")
    type(app.textViews["Page content"], "Bring a second map.")
    XCTAssertTrue(button("Save page").isHittable)
    try fixture("writing")
    tab("Library")
    find(app.textFields["Search titles"])
    app.terminate()

    // Keep iOS, Keychain and SQLite running normally. Only the disposable
    // HTTPS server goes away. A cached preview must never record a result.
    try fixture("offline")
    app.launch()
    button("Preview lesson 2").tap()
    find(app.staticTexts["Leave the route cards face down."])
    XCTAssertFalse(app.buttons["Mark complete"].exists)
    button("Close").tap()
    tab("Create")
    find(app.staticTexts["Draft restored on this device."])
    XCTAssertEqual(find(app.textViews["Page content"]).value as? String, "Bring a second map.")
    try fixture("restored")
    button("Save page").tap()
    find(app.staticTexts["Saved on this device. Check sync in Connect."])
    tab("Connect")
    find(app.staticTexts["Pending note · saved on this device"])
    try fixture("online")
    button("Sync changes now").tap()
    find(app.staticTexts["No changes waiting to sync."])
    tab("Library")
    button("Pier notes, updated").tap()
    find(app.staticTexts["Bring a second map."])
    button("Done").tap()

    tab("Home")
    button("Open lesson 2").tap()
    button("Mark complete").tap()
    find(app.staticTexts["2 lessons completed"])
    try fixture("finished")
    app.terminate()
    if UIDevice.current.userInterfaceIdiom == .phone {
      try checkShares(into: app)
    }
    try fixture("viewer")
    app.launch()
    find(app.staticTexts["2 lessons completed"])
    XCTAssertFalse(app.buttons["Create"].exists)
    tab("Library")
    button("Pier notes, updated").tap()
    find(app.staticTexts["Bring a second map."])
    XCTAssertFalse(app.buttons["Edit Markdown"].exists)
    button("Done").tap()
    tab("Connect")
    button("Sign out").tap()
    find(app.buttons["Sign in with password"])
  }
}
