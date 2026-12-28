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
    let request = URLRequest(url: url, timeoutInterval: 150)
    URLSession.shared.dataTask(with: request) { _, response, error in
      XCTAssertNil(error)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 155)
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
  private func type(_ text: String, into field: XCUIElement) {
    // Wait for each key event to finish. A single burst can lose keys on a
    // busy simulator. Do not repair the text or skip the value assertion.
    for character in text { field.typeText(String(character)) }
  }

  @MainActor
  private func press(_ control: XCUIElement, in app: XCUIApplication, line: UInt = #line) {
    // XCTest can auto-scroll an on-screen control to (-1, -1), including
    // the presenting view after a sheet closes. Never guess a screen point.
    let frame = control.frame
    let window = app.frame
    let center = CGPoint(x: frame.midX, y: frame.midY)
    guard control.isEnabled, !frame.isEmpty, window.contains(center) else {
      XCTFail("Unavailable control \(control.label) at \(frame)", file: #filePath, line: line)
      return
    }
    app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: center.x - window.minX, dy: center.y - window.minY)).tap()
  }

  @MainActor
  private func enter(_ value: String, in field: XCUIElement, app: XCUIApplication? = nil, line: UInt = #line) {
    let input = find(field, line: line)
    if let app { press(input, in: app, line: line) } else { input.tap() }
    type(value, into: field)
    XCTAssertEqual(field.value as? String, value, file: #filePath, line: line)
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
    XCTAssertTrue(demo.waitForExistence(timeout: 90))
    XCTAssertTrue(demo.wait(for: \.isHittable, toEqual: true, timeout: 10))
    try fixture("demo-start")
    demo.tap()
    func lesson(_ label: String, line: UInt = #line) -> XCUIElement {
      find(go.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch, line: line)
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
    enter("Boat house", in: go.textViews["Title"])
    enter("Return both maps.", in: go.textViews["Page content"])
    try fixture("demo-writing")
    find(go.buttons["Hide keyboard"]).tap()
    XCTAssertTrue(go.keyboards.firstMatch.waitForNonExistence(timeout: 8))
    XCTAssertEqual(find(go.textViews["Page content"]).value as? String, "Return both maps.")
    find(go.buttons["Save page"]).tap()
    find(go.staticTexts["Saved to Library."])
    find(go.buttons["Activity"]).tap()
    find(go.buttons.matching(NSPredicate(format: "label CONTAINS 'Boat house'")).firstMatch).tap()
    find(go.staticTexts["Return both maps."])
    try fixture("demo-page")

    find(go.buttons["Edit Markdown"]).tap()
    let editor = find(go.textViews["Edit Markdown"])
    editor.tap()
    type("\n\nCheck the rope.", into: editor)
    find(go.buttons["Cancel edit"]).tap()
    find(go.alerts.buttons["Keep edit"]).tap()
    XCTAssertEqual(editor.value as? String, "Return both maps.\n\nCheck the rope.")
    find(go.buttons["Save changes"]).tap()
    find(go.staticTexts["Changes saved."])
    find(go.buttons["Done"]).tap()
    find(go.buttons["Library"]).tap()
    let saved = go.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Boat house, updated'")).firstMatch
    find(saved).tap()
    find(go.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Return both maps.' AND label CONTAINS 'Check the rope.'")).firstMatch)
    try fixture("demo-edited")
    find(go.buttons["Done"]).tap()

    find(go.buttons["Connect"]).tap()
    find(go.buttons["Leave demo"]).tap()
    find(go.alerts.buttons["Leave demo"]).tap()
    find(demo).tap()
    _ = lesson("Start lesson 1")
    find(go.buttons["Library"]).tap()
    enter("Boat house", in: go.textFields["Search titles"])
    find(go.staticTexts["No matching titles"])
    XCTAssertFalse(saved.exists)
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
    func button(_ label: String, line: UInt = #line) -> XCUIElement {
      find(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch, line: line)
    }
    func tap(_ label: String, line: UInt = #line) {
      press(button(label, line: line), in: app, line: line)
    }

    try fixture("appearance-dark")
    app.launch()
    button("Sign in with password")
    try fixture("dark")
    app.terminate()
    try fixture("appearance-light")
    app.launch()
    button("Sign in with password")
    try fixture("light")
    button("Use dashboard code").tap()
    let code = find(app.textFields["Eight-digit code"])
    let pair = button(UIDevice.current.userInterfaceIdiom == .pad ? "Pair this iPad" : "Pair this iPhone")
    XCTAssertFalse(pair.isEnabled)
    try fixture("pairing")
    let address = app.textFields["Server address"]
    enter(origin, in: address)
    enter("00123456", in: code)
    XCTAssertTrue(pair.isEnabled)
    address.tap()
    address.typeText("1")
    XCTAssertFalse(pair.isEnabled)
    let remaining = code.value as? String ?? ""
    XCTAssertTrue(remaining.isEmpty || remaining == code.placeholderValue)
    button("Cancel").tap()
    button("Sign in with password").tap()
    enter(origin, in: app.textFields["Server address"])
    enter("reader@example.test", in: app.textFields["Email"])
    let password = find(app.secureTextFields["Password"])
    password.tap()
    type("example", into: password)
    find(app.buttons["Sign in"]).tap()

    // Check the session on a cold launch. The initial password form can
    // trigger a delayed iOS save prompt over the first lesson.
    button("Open lesson 1")
    app.terminate()
    app.launch()
    button("Open lesson 1")
    try fixture("home")
    tap("Open lesson 1")
    button("Mark complete")
    XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Open lesson 1'")).firstMatch.exists,
                   "Home must not remain accessible through an open lesson")
    tap("Close")
    tap("Open lesson 1")
    tap("Mark complete")
    find(app.staticTexts["This lesson changed. Reopen the assignment to read the latest version."])
    try fixture("changed")
    tap("Close")
    tap("Open lesson 1")
    find(app.staticTexts["Stack the new maps by the door."])
    tap("Mark complete")
    tap("Open lesson 2")
    button("Mark complete")
    try fixture("lesson")
    tap("Close")

    tap("Create")
    enter("Pier notes", in: app.textViews["Title"], app: app)
    enter("Bring a second map.", in: app.textViews["Page content"], app: app)
    XCTAssertTrue(button("Save page").isHittable)
    try fixture("writing")
    tap("Hide keyboard")
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 8))
    XCTAssertEqual(find(app.textViews["Page content"]).value as? String, "Bring a second map.")
    tap("Library")
    find(app.textFields["Search titles"])
    app.terminate()

    // Keep iOS, Keychain and SQLite running normally. Only the disposable
    // HTTPS server goes away. A cached preview must never record a result.
    try fixture("offline")
    app.launch()
    tap("Preview lesson 2")
    find(app.staticTexts["Leave the route cards face down."])
    XCTAssertFalse(app.buttons["Mark complete"].exists)
    tap("Close")
    tap("Create")
    find(app.staticTexts["Draft restored on this device."])
    XCTAssertEqual(find(app.textViews["Page content"]).value as? String, "Bring a second map.")
    try fixture("restored")
    tap("Save page")
    find(app.staticTexts["Saved on this device. Check sync in Connect."])
    tap("Connect")
    find(app.staticTexts["Pending note · saved on this device"])
    try fixture("online")
    tap("Sync changes now")
    find(app.staticTexts["No changes waiting to sync."])
    tap("Library")
    tap("Pier notes, updated")
    find(app.staticTexts["Bring a second map."])
    tap("Done")

    tap("Home")
    tap("Open lesson 2")
    tap("Mark complete")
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
    tap("Library")
    tap("Pier notes, updated")
    find(app.staticTexts["Bring a second map."])
    XCTAssertFalse(app.buttons["Edit Markdown"].exists)
    tap("Done")
    tap("Connect")
    tap("Sign out")
    find(app.buttons["Sign in with password"])
  }
}
