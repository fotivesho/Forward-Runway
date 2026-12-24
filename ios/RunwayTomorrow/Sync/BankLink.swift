import Foundation
import SwiftData
import SwiftUI
import UIKit
import LinkKit

/// Plaid Link inside the app: the website starts it (it holds the bank keys), Plaid's own screens let you
/// pick and sign in to your bank, then the website saves the connection and pulls everything in, and the
/// phone syncs. Read-only: Plaid never lets us move money.
@Observable final class BankLink {
    static let shared = BankLink()
    private(set) var working = false
    private(set) var message: String?
    private(set) var failed = false
    /// Kept while Link is open, so a bank that signs in on its own site can hand you back (resume).
    private var handler: (any Handler)?

    private enum Outcome { case linked(token: String, bank: String), closed(String?), broken(String) }

    func connect(_ context: ModelContext) async {
        guard !working else { return }
        working = true
        failed = false
        message = nil
        defer { working = false; handler = nil }
        let start = await CloudSync.shared.bank(["action": "start"])
        guard start.ok, let token = start.token else { return fail(start.message ?? "Couldn't start the bank connection. Try again.") }
        let outcome: Outcome = await withCheckedContinuation { cont in
            let once = Once()
            var config = LinkTokenConfiguration(token: token) { success in
                once.run { cont.resume(returning: .linked(token: success.publicToken, bank: success.metadata.institution.name)) }
            }
            config.onExit = { exit in
                once.run { cont.resume(returning: .closed(exit.error.map { $0.displayMessage ?? $0.errorMessage })) }
            }
            switch Plaid.create(config) {
            case .success(let h):
                handler = h
                guard let top = Self.topController() else {
                    once.run { cont.resume(returning: .broken("Couldn't open the bank screen. Try again.")) }
                    return
                }
                h.open(presentUsing: .viewController(top))
            case .failure:
                once.run { cont.resume(returning: .broken("Couldn't open the bank screen. Try again.")) }
            }
        }
        switch outcome {
        case .closed(let why):
            if let why { fail(why) }
        case .broken(let why):
            fail(why)
        case .linked(let publicToken, let name):
            message = "Bringing in \(name)… this can take a minute."
            let done = await CloudSync.shared.bank(["action": "finish", "publicToken": publicToken, "institution": name])
            guard done.ok else { return fail(done.message ?? "Couldn't connect the bank. Try again.") }
            await CloudSync.shared.sync(context, force: true)
            withAnimation(.smooth) { message = done.message ?? "Connected." }
        }
    }

    /// A bank that signed you in on its own site sends you back here (runwaytomorrow.com/plaid).
    func resume(_ url: URL) {
        guard url.path.hasPrefix("/plaid") else { return }
        handler?.resumeAfterTermination(from: url)
    }

    private func fail(_ text: String) {
        failed = true
        withAnimation(.smooth) { message = text }
    }

    private static func topController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }
            ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.keyWindow?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    /// Plaid calls back once, but a continuation must never be resumed twice.
    private final class Once {
        private var done = false
        func run(_ body: () -> Void) {
            guard !done else { return }
            done = true
            body()
        }
    }
}
