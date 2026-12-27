import UIKit
import UniformTypeIdentifiers

final class ShareIntoViewController: UIViewController {
  private var started = false

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !started else { return }
    started = true
    let providers = (extensionContext?.inputItems as? [NSExtensionItem])?.flatMap { $0.attachments ?? [] } ?? []
    guard providers.count == 1, let provider = providers.first else {
      return finish("Share one item at a time", "Select one file, link or text selection and share it again.")
    }
    guard let group = Bundle.main.object(forInfoDictionaryKey: "AppGroupId") as? String,
          let defaults = UserDefaults(suiteName: group),
          let store = ShareIntoFileStore(appGroupId: group) else {
      return finish("Couldn’t open SET storage", "Open SET and try sharing again.")
    }
    let inbox = ShareInbox(defaults: defaults)
    guard !inbox.occupied else {
      return finish("An item is waiting in SET", "Open SET to review it, then share this item again.")
    }
    let spinner = UIActivityIndicatorView(style: .large)
    spinner.center = view.center
    spinner.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
    spinner.accessibilityLabel = "Preparing item for SET"
    view.addSubview(spinner)
    spinner.startAnimating()
    Task {
      defer { spinner.stopAnimating() }
      do {
        store.removeStaleFiles()
        let item = try await Self.read(provider, store: store)
        try inbox.put(item)
        finish("Ready in SET", "Open SET to review the item in Create. Nothing has been uploaded.")
      } catch {
        finish("Couldn’t share this item", "Try again or add it directly in Create.")
      }
    }
  }

  private func finish(_ title: String, _ message: String) {
    let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Done", style: .default) { [weak self] _ in
      self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    })
    present(alert, animated: true)
  }

  private nonisolated static func read(_ provider: NSItemProvider, store: ShareIntoFileStore) async throws -> SharePayload {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    if types.contains(.fileURL) {
      let value = try await provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil)
      guard let file = value as? NSURL, file.isFileURL else { throw CocoaError(.fileReadUnknown) }
      let url = file as URL
      return try stage(url, name: url.lastPathComponent, store: store)
    }
    if types.contains(where: { $0.conforms(to: .url) }) {
      let value = try await provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil)
      guard let link = value as? NSURL, !link.isFileURL else { throw CocoaError(.fileReadUnknown) }
      return SharePayload(type: .url, value: (link as URL).absoluteString, mimeType: "text/uri-list", metadata: nil)
    }
    if types.contains(where: { $0.conforms(to: .text) }) {
      let value = try await provider.loadItem(forTypeIdentifier: UTType.text.identifier, options: nil)
      guard let text = value as? NSString, text.length > 0 else { throw CocoaError(.fileReadUnknown) }
      return SharePayload(type: .text, value: text as String, mimeType: "text/plain", metadata: nil)
    }
    guard let type = types.first(where: { $0.conforms(to: .data) }) else { throw CocoaError(.fileReadUnknown) }
    let name = provider.suggestedName
    // The provider owns this URL only until its callback returns. Copy
    // directly into the App Group instead of loading a movie into memory.
    return try await withCheckedThrowingContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
        guard let url else {
          continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
          return
        }
        continuation.resume(with: Result { try stage(url, name: name ?? url.lastPathComponent, store: store) })
      }
    }
  }

  private nonisolated static func stage(_ url: URL, name: String, store: ShareIntoFileStore) throws -> SharePayload {
    var filename = safeShareFileName(name, fallback: "Attachment")
    if (filename as NSString).pathExtension.isEmpty && !url.pathExtension.isEmpty {
      filename += "." + url.pathExtension
    }
    let target = try store.makeDestination(fileName: filename)
    let type = UTType(filenameExtension: target.pathExtension)
    return try ShareInbox.copyFile(url, to: target, mime: type?.preferredMIMEType ?? "application/octet-stream")
  }
}
