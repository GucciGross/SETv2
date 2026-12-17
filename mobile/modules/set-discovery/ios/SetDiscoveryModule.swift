import ExpoModulesCore
import Foundation

public final class SetDiscoveryModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SetDiscovery")
    AsyncFunction("nearby") { (promise: Promise) in
      DispatchQueue.main.async {
        Scan().begin(promise)
      }
    }
  }
}

private final class Scan: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
  private let browser = NetServiceBrowser()
  private var services: [NetService] = []
  private var results = Set<String>()

  func begin(_ promise: Promise) {
    browser.delegate = self
    browser.searchForServices(ofType: "_set-connect._tcp.", inDomain: "local.")
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [self] in
      browser.stop()
      services.forEach { $0.stop() }
      promise.resolve(Array(results))
    }
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
    guard services.count < 20 else { return }
    services.append(service)
    service.delegate = self
    service.resolve(withTimeout: 2)
  }

  func netServiceDidResolveAddress(_ sender: NetService) {
    guard let txt = sender.txtRecordData(),
          let data = NetService.dictionary(fromTXTRecord: txt)["origin"],
          let address = String(data: data, encoding: .utf8),
          address.utf8.count < 256 else { return }
    results.insert(address)
  }
}
