import Foundation

// Expo reads one array from the shared defaults when SET becomes active.
// Leave the previous item intact until the user has opened SET.
struct ShareInbox {
  let defaults: UserDefaults

  var occupied: Bool {
    guard let data = defaults.data(forKey: SHARE_INTO_DEFAULTS_KEY),
          let items = try? JSONDecoder().decode([SharePayload].self, from: data) else { return false }
    return !items.isEmpty
  }

  func put(_ item: SharePayload) throws {
    guard !occupied else { throw CocoaError(.fileWriteFileExists) }
    let data = try JSONEncoder().encode([item])
    defaults.set(data, forKey: SHARE_INTO_DEFAULTS_KEY)
    guard defaults.data(forKey: SHARE_INTO_DEFAULTS_KEY) == data else {
      throw CocoaError(.fileWriteUnknown)
    }
  }

  static func copyFile(_ source: URL, to destination: URL, mime: String) throws -> SharePayload {
    let values = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true else {
      throw CocoaError(.fileReadUnsupportedScheme)
    }
    try FileManager.default.copyItem(at: source, to: destination)
    return SharePayload(type: .file, value: destination.absoluteString, mimeType: mime,
      metadata: ShareMetadata(originalName: destination.lastPathComponent, size: values.fileSize))
  }
}
