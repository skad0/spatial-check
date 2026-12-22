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
            // Loopback only: the response holds whatever is on screen, and anyone on the network could ask.
            let parameters = NWParameters.tcp
            parameters.requiredInterfaceType = .loopback
            let l = try NWListener(using: parameters, on: nwPort)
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
        if let field = view as? UITextField {
            node["value"] = field.text ?? ""
        } else if let textView = view as? UITextView {
            node["value"] = textView.text ?? ""
        }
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

    /// Alerts, sheets and popovers are ordinary views; what makes them one is how their controller is shown.
    private static func presentedType(for view: UIView) -> String? {
        guard let controller = view.next as? UIViewController, controller.view === view else { return nil }
        if let alert = controller as? UIAlertController {
            return alert.preferredStyle == .alert ? "XCUIElementTypeAlert" : "XCUIElementTypeSheet"
        }
        guard controller.presentingViewController?.presentedViewController === controller else { return nil }
        switch controller.modalPresentationStyle {
        case .popover: return "XCUIElementTypePopover"
        case .pageSheet, .formSheet: return "XCUIElementTypeSheet"
        default: return nil
        }
    }

    private static func xcuiType(for view: UIView) -> String {
        if let presented = presentedType(for: view) { return presented }
        if view.accessibilityTraits.contains(.header) { return "XCUIElementTypeHeading" }
        if view is UITableViewCell || view is UICollectionViewCell { return "XCUIElementTypeCell" }
        if view is UITableView { return "XCUIElementTypeTable" }
        if view is UICollectionView { return "XCUIElementTypeCollectionView" }
        if view is UINavigationBar { return "XCUIElementTypeNavigationBar" }
        if view is UITabBar { return "XCUIElementTypeTabBar" }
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
