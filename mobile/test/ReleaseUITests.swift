import XCTest

final class ReleaseUITests: XCTestCase {
  @MainActor
  func testWorkspace() async throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    let origin = try XCTUnwrap(Bundle(for: Self.self).object(forInfoDictionaryKey: "FixtureOrigin") as? String)
    func fixture(_ action: String) async throws {
      let url = try XCTUnwrap(URL(string: origin + "/test/" + action))
      let (_, response) = try await URLSession.shared.data(from: url)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    }
    @discardableResult
    func find(_ element: XCUIElement, line: UInt = #line) -> XCUIElement {
      XCTAssertTrue(element.waitForExistence(timeout: 12), element.description, file: #filePath, line: line)
      return element
    }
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
    XCTAssertFalse(button("Pair this iPhone").isEnabled)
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
    try await fixture("lesson")
    button("Close").tap()

    tab("Create")
    type(app.textViews["Title"], "Pier notes")
    type(app.textViews["Page content"], "Bring a second map.")
    XCTAssertTrue(button("Save page").isHittable)
    try await fixture("writing")
    tab("Library")
    find(app.textFields["Search titles"])
    app.terminate()

    // Keep iOS, Keychain and SQLite running normally. Only the disposable
    // HTTPS server goes away. A cached preview must never record a result.
    try await fixture("offline")
    app.launch()
    button("Preview lesson 2").tap()
    find(app.staticTexts["Leave the route cards face down."])
    XCTAssertFalse(app.buttons["Mark complete"].exists)
    button("Close").tap()
    tab("Create")
    find(app.staticTexts["Draft restored on this device."])
    XCTAssertEqual(find(app.textViews["Page content"]).value as? String, "Bring a second map.")
    try await fixture("restored")
    button("Save page").tap()
    find(app.staticTexts["Saved on this device. Check sync in Connect."])
    tab("Connect")
    find(app.staticTexts["Pending note · saved on this device"])
    try await fixture("online")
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
    try await fixture("finished")
    app.terminate()
    try await fixture("viewer")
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
