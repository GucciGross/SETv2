import SwiftUI

// A separate simulator app with no access to SET's App Group or API.
@main
struct ShareSource: App {
  var body: some Scene {
    WindowGroup {
      VStack(spacing: 32) {
        ShareLink("Share a note", item: "Bring the paper maps.")
        ShareLink("Share a link", item: URL(string: "https://maps.example.test/route")!)
      }
    }
  }
}
