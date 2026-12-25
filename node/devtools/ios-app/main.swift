// A wallet's own browser, as small as it gets: a web view in an app. `ios.ts` builds it, puts it on the simulator and gives it
// the page to open. What the page asks to be tapped is run as a tap, which a script inside the page cannot do.
import UIKit
import WebKit

final class Screen: UIViewController, WKScriptMessageHandler, WKUIDelegate {
  private var web: WKWebView!
  override func viewDidLoad() {
    super.viewDidLoad()
    let c = WKWebViewConfiguration()
    c.userContentController.add(self, name: "tap")
    web = WKWebView(frame: .zero, configuration: c)
    web.uiDelegate = self
    web.translatesAutoresizingMaskIntoConstraints = false
    view.backgroundColor = .black
    view.addSubview(web)
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: view.leadingAnchor), web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    if let to = CommandLine.arguments.last, let url = URL(string: to) { web.load(URLRequest(url: url)) }
  }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    if let js = m.body as? String { web.evaluateJavaScript(js) }
  }
  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}

@main final class App: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = Screen()
    window?.makeKeyAndVisible()
    return true
  }
}
