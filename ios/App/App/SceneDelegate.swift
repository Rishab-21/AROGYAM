import UIKit
import Capacitor
import CoreMotion

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = ArogyamBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}


final class ArogyamBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PhoneHealthPlugin())
    }
}

@objc(PhoneHealthPlugin)
final class PhoneHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PhoneHealthPlugin"
    let jsName = "PhoneHealth"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateWidget", returnType: CAPPluginReturnPromise)
    ]

    private let pedometer = CMPedometer()
    private var stepCountToday = 0
    private var isUpdating = false
    private var activeObserver: NSObjectProtocol?

    @objc override func load() {
        activeObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.refreshTodayAndNotify() }
    }

    @objc func start(_ call: CAPPluginCall) {
        guard CMPedometer.isStepCountingAvailable() else {
            call.resolve(["steps": 0, "available": false])
            return
        }
        queryToday { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure(let error): call.reject("Allow Motion & Fitness access to read steps.", nil, error)
            case .success(let steps):
                self.stepCountToday = steps
                self.startLiveUpdates()
                call.resolve(["steps": steps, "available": true])
            }
        }
    }

    @objc func updateWidget(_ call: CAPPluginCall) {
        call.resolve()
    }

    private func queryToday(completion: @escaping (Result<Int, Error>) -> Void) {
        let now = Date()
        let start = Calendar.current.startOfDay(for: now)
        pedometer.queryPedometerData(from: start, to: now) { data, error in
            if let error { completion(.failure(error)); return }
            completion(.success(data?.numberOfSteps.intValue ?? 0))
        }
    }

    private func refreshTodayAndNotify() {
        guard CMPedometer.isStepCountingAvailable() else { return }
        queryToday { [weak self] result in
            guard let self, case .success(let steps) = result else { return }
            self.stepCountToday = steps
            self.notifyListeners("steps", data: ["steps": steps, "available": true])
            self.startLiveUpdates()
        }
    }

    private func startLiveUpdates() {
        guard !isUpdating, CMPedometer.isStepCountingAvailable() else { return }
        isUpdating = true
        pedometer.startUpdates(from: Date()) { [weak self] data, error in
            guard let self, error == nil, let data else { return }
            let steps = self.stepCountToday + data.numberOfSteps.intValue
            self.notifyListeners("steps", data: ["steps": steps, "available": true])
        }
    }

    deinit {
        pedometer.stopUpdates()
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
    }
}
