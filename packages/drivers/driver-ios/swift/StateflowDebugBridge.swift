// Reference #if DEBUG Swift Tier-2 UIWindow Inspector for Stateflow (@spatial-check/driver-ios).
// Drop into a Simulator/Debug build to expose exact `clipsToBounds`, `UIScrollView.contentSize`,
// and `UILabel.sizeThatFits()` truncation metrics on http://127.0.0.1:8101/spatial-tree in < 5ms.

#if DEBUG && canImport(UIKit)
import Foundation
import Network
import UIKit

public final class StateflowDebugBridge {
    public static let shared = StateflowDebugBridge()
    private var listener: NWListener?

    public func start(port: UInt16 = 8101) {
        guard listener == nil, let nwPort = NWEndpoint.Port(rawValue: port) else { return }
        do {
            let l = try NWListener(using: .tcp, on: nwPort)
            l.newConnectionHandler = { conn in
                conn.start(queue: .global(qos: .userInitiated))
                conn.receive(minimumIncompleteLength: 1, maximumLength: 4096) { _, _, _, _ in
                    DispatchQueue.main.async {
                        let json = Self.dumpWindowTreeJSON()
                        let response = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(json.utf8.count)\r\nConnection: close\r\n\r\n\(json)"
                        conn.send(content: response.data(using: .utf8), completion: .contentProcessed { _ in conn.cancel() })
                    }
                }
            }
            l.start(queue: .global(qos: .utility))
            listener = l
        } catch {}
    }

    public static func dumpWindowTreeJSON() -> String {
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let window = scene.windows.first(where: { $0.isKeyWindow }) ?? scene.windows.first
        else { return "{}" }
        let dict = serializeView(window, in: window)
        guard let data = try? JSONSerialization.data(withJSONObject: dict),
              let str = String(data: data, encoding: .utf8)
        else { return "{}" }
        return str
    }

    private static func serializeView(_ view: UIView, in window: UIWindow) -> [String: Any] {
        let frame = view.convert(view.bounds, to: window)
        let roleType = xcuiType(for: view)
        var node: [String: Any] = [
            "type": roleType,
            "name": view.accessibilityIdentifier ?? "",
            "label": view.accessibilityLabel ?? (view as? UILabel)?.text ?? (view as? UIButton)?.currentTitle ?? "",
            "rect": ["x": frame.origin.x, "y": frame.origin.y, "width": frame.size.width, "height": frame.size.height],
            "isVisible": !view.isHidden && view.alpha > 0.01,
            "isEnabled": (view as? UIControl)?.isEnabled ?? true,
            "isHittable": view.isUserInteractionEnabled && !view.isHidden,
            "clipsToBounds": view.clipsToBounds
        ]
        if let scroll = view as? UIScrollView {
            node["isScrollable"] = true
            node["contentSize"] = ["width": scroll.contentSize.width, "height": scroll.contentSize.height]
        } else if let label = view as? UILabel {
            let maxW = label.numberOfLines == 1 ? CGFloat.greatestFiniteMagnitude : frame.size.width
            let fit = label.sizeThatFits(CGSize(width: maxW, height: .greatestFiniteMagnitude))
            node["clipsToBounds"] = true
            node["intrinsicSize"] = ["width": fit.width, "height": fit.height]
        }
        node["children"] = view.subviews
            .filter { !$0.isHidden && $0.alpha > 0.01 }
            .map { serializeView($0, in: window) }
        return node
    }

    private static func xcuiType(for view: UIView) -> String {
        if view is UIButton { return "XCUIElementTypeButton" }
        if view is UILabel { return "XCUIElementTypeStaticText" }
        if view is UITextField { return "XCUIElementTypeTextField" }
        if view is UITextView { return "XCUIElementTypeTextView" }
        if view is UISwitch { return "XCUIElementTypeSwitch" }
        if view is UIScrollView { return "XCUIElementTypeScrollView" }
        if view is UIImageView { return "XCUIElementTypeImage" }
        return "XCUIElementTypeOther"
    }
}
#endif
