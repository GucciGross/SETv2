import Foundation

// Compile against Expo's own wire types. No simulator, push account or
// shared device preferences are needed for this part of the iOS check.
@main
struct ShareInboxTests {
  static func main() throws {
    let suite = "set-share-test-" + UUID().uuidString
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let inbox = ShareInbox(defaults: defaults)
    func read() throws -> SharePayload {
      let data = defaults.data(forKey: SHARE_INTO_DEFAULTS_KEY)!
      let items = try JSONDecoder().decode([SharePayload].self, from: data)
      precondition(items.count == 1)
      return items[0]
    }

    for (kind, value) in [(ShareType.text, "Épreuve 07"), (.url, "https://example.test/press")] {
      let item = SharePayload(type: kind, value: value, mimeType: "text/plain", metadata: nil)
      try inbox.put(item)
      precondition(inbox.occupied)
      do {
        try inbox.put(SharePayload(type: .text, value: "Second", mimeType: "text/plain", metadata: nil))
        preconditionFailure("Replaced an item before SET consumed it")
      } catch let error as CocoaError {
        precondition(error.code == .fileWriteFileExists)
      }
      let stored = try read()
      precondition(stored.type == kind && stored.value == value)
      defaults.removeObject(forKey: SHARE_INTO_DEFAULTS_KEY)
      precondition(!inbox.occupied)
    }

    let fs = FileManager.default
    let directory = fs.temporaryDirectory.appendingPathComponent(suite)
    try fs.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? fs.removeItem(at: directory) }
    let source = directory.appendingPathComponent("Original")
    let copy = directory.appendingPathComponent("Épreuve 50%.pdf")
    let bytes = Data([0, 2, 4, 8, 16, 255])
    try bytes.write(to: source)
    try inbox.put(ShareInbox.copyFile(source, to: copy, mime: "application/pdf"))
    let file = try read()
    precondition(file.type == .file && file.mimeType == "application/pdf")
    precondition(file.metadata?.originalName == "Épreuve 50%.pdf" && file.metadata?.size == bytes.count)
    let result = try Data(contentsOf: URL(string: file.value)!)
    precondition(result == bytes && fs.fileExists(atPath: source.path))
    let link = directory.appendingPathComponent("Link")
    try fs.createSymbolicLink(at: link, withDestinationURL: source)
    for invalid in [link, directory] {
      let destination = directory.appendingPathComponent("Unexpected")
      do {
        _ = try ShareInbox.copyFile(invalid, to: destination, mime: "application/octet-stream")
        preconditionFailure("Copied a directory or symbolic link")
      } catch {
        precondition(!fs.fileExists(atPath: destination.path))
      }
    }
    print("PASS  Share inbox text, URL, occupied slot, filename, file bytes and rejected non-files")
  }
}
