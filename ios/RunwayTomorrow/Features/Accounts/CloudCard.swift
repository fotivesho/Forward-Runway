import SwiftData
import SwiftUI
import RunwayKit

/// Your account on the website: sign in to see your own numbers here and keep the phone and website in step.
struct CloudCard: View {
    @Environment(\.modelContext) private var context
    @State private var cloud = CloudSync.shared
    @State private var signingIn = false
    @State private var confirmingSignOut = false
    @State private var comparing = false
    @State private var voicing = false
    @State private var bank = BankLink.shared

    var body: some View {
        Group {
            if cloud.signedIn { signedIn } else { invite }
        }
        .sheet(isPresented: $signingIn) { SignInSheet() }
        .sheet(isPresented: $comparing) { CompareSheet() }
        .sheet(isPresented: $voicing) { VoiceSheet().presentationDetents([.medium]) }
        .confirmationDialog("Sign out on this iPhone?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await cloud.signOut(context: context) } }
        } message: {
            Text("Your numbers stay safe in your account. This iPhone goes back to the sample household.")
        }
    }

    private var invite: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                IconBadge(symbol: "person.crop.circle.badge.checkmark", tint: Theme.brand, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Bring in your own numbers")
                        .font(.headline)
                        .foregroundStyle(Theme.display)
                    Text("You're looking at a sample household.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            Text("Sign in with your Runway Tomorrow account and this iPhone shows your money, in step with the website.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Button("Sign in") { signingIn = true }
                .buttonStyle(.brand)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            HeroGlow(tint: Theme.brand)
                .clipShape(.rect(cornerRadius: 28, style: .continuous))
        }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 1))
    }

    private var signedIn: some View {
        VStack(alignment: .leading, spacing: 12) {
            account
            connect
        }
        .padding(14)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
        .animation(.snappy, value: cloud.status)
        .animation(.snappy, value: bank.working)
    }

    /// Connect a bank (Plaid, read-only): balances, card bills and transactions come in on their own.
    private var connect: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                Task { await bank.connect(context) }
            } label: {
                HStack(spacing: 8) {
                    if bank.working { ProgressView().tint(Theme.onBrand) } else { Image(systemName: "building.columns.fill") }
                    Text(bank.working ? "Connecting…" : "Connect a bank")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.brand)
            .disabled(bank.working)
            if let m = bank.message {
                Text(m)
                    .font(.footnote)
                    .foregroundStyle(bank.failed ? Theme.warn : .secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .transition(.opacity)
            } else {
                Text("Read-only through Plaid. We never move money.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var account: some View {
        HStack(spacing: 12) {
            IconBadge(symbol: symbol, tint: tint, size: 40)
                .symbolEffect(.pulse, isActive: cloud.status == .syncing)
            VStack(alignment: .leading, spacing: 2) {
                Text(cloud.email ?? "Your account")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                    .truncationMode(.middle)
                TimelineView(.periodic(from: .now, by: 30)) { _ in
                    Text(statusText)
                        .font(.footnote)
                        .foregroundStyle(isProblem ? Theme.warn : .secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 8)
            Menu {
                Button { Task { await cloud.sync(context, force: true) } } label: { Label("Sync now", systemImage: "arrow.triangle.2.circlepath") }
                Button { voicing = true } label: { Label("How smart help writes", systemImage: "text.bubble") }
                Button { comparing = true } label: { Label("Compare with website", systemImage: "checklist") }
                Button(role: .destructive) { confirmingSignOut = true } label: { Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right") }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Theme.display)
                    .frame(width: 34, height: 34)
                    .contentShape(.circle)
            }
            .menuStyle(.button)
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .accessibilityLabel("Account options")
        }
    }

    private var isProblem: Bool { if case .problem = cloud.status { return true }; return false }

    private var symbol: String {
        switch cloud.status {
        case .syncing: "arrow.triangle.2.circlepath"
        case .problem: "exclamationmark.icloud.fill"
        default: "checkmark.icloud.fill"
        }
    }

    private var tint: Color { isProblem ? Theme.warn : Theme.brand }

    private var statusText: String {
        switch cloud.status {
        case .signedOut: return "Signed out"
        case .syncing: return "Syncing with your account…"
        case .problem(let m): return m
        case .synced(let at):
            let skipped = cloud.skipped > 0 ? " · \(cloud.skipped) change\(cloud.skipped == 1 ? "" : "s") the website didn't take" : ""
            if at == .distantPast { return "In step with the website" + skipped }
            let ago = Date().timeIntervalSince(at)
            return (ago < 60 ? "Synced just now" : "Synced \(at.formatted(.relative(presentation: .named)))") + skipped
        }
    }
}

/// "Compare with website": exactly where the phone's numbers part from the website's, if anywhere.
struct CompareSheet: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var findings: [InputCheck.Finding]?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let error {
                    Section {
                        Label(error, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(Theme.warn)
                    }
                } else if let findings {
                    if findings.isEmpty {
                        Section {
                            Label("The phone and the website agree on everything.", systemImage: "checkmark.seal.fill")
                                .foregroundStyle(Theme.brand)
                                .font(.headline)
                        }
                    } else {
                        Section {
                            Text("Take a screenshot of this and send it over: it shows exactly what differs.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        ForEach(findings) { f in
                            Section(f.section) {
                                ForEach(f.lines, id: \.self) { line in
                                    Text(line)
                                        .font(.footnote.monospacedDigit())
                                        .textSelection(.enabled)
                                }
                            }
                        }
                    }
                } else {
                    Section {
                        HStack(spacing: 12) {
                            ProgressView()
                            Text("Syncing, then comparing with the website…")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .navigationTitle("Compare with website")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                if findings != nil, !(findings ?? []).isEmpty {
                    ToolbarItem(placement: .topBarLeading) {
                        ShareLink(item: (findings ?? []).map { "\($0.section)\n" + $0.lines.joined(separator: "\n") }.joined(separator: "\n\n")) {
                            Image(systemName: "square.and.arrow.up")
                        }
                    }
                }
            }
            .task {
                do { findings = try await CloudSync.shared.compare(context) } catch { self.error = error.localizedDescription }
            }
        }
    }
}

/// How smart help writes (Settings on the website): Clear, Friendly or Just the facts, each with a sample.
/// Changing it clears saved notes, so the next ones come in the new voice.
struct VoiceSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var voice: SmartVoice?
    @State private var picked: String?
    @State private var failed = false

    var body: some View {
        NavigationStack {
            List {
                if let voice {
                    Section {
                        ForEach(voice.voices) { v in
                            Button { pick(v.id) } label: {
                                HStack(alignment: .top, spacing: 12) {
                                    Image(systemName: (picked ?? voice.style) == v.id ? "checkmark.circle.fill" : "circle")
                                        .font(.title3)
                                        .foregroundStyle((picked ?? voice.style) == v.id ? Theme.brand : Color.secondary)
                                        .contentTransition(.symbolEffect(.replace))
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(v.label).font(.headline).foregroundStyle(Theme.display)
                                        Text("\u{201C}\(v.sample)\u{201D}").font(.subheadline).foregroundStyle(.secondary)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                        }
                    } footer: {
                        Text(failed ? "Couldn't save that. Check your connection and try again." : "The same setting as on the website.")
                            .foregroundStyle(failed ? Theme.warn : .secondary)
                    }
                } else {
                    HStack(spacing: 12) { ProgressView(); Text("Loading…").foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("How it writes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .sensoryFeedback(.selection, trigger: picked)
            .task { voice = await CloudSync.shared.smartVoice() }
        }
    }

    private func pick(_ id: String) {
        guard id != (picked ?? voice?.style) else { return }
        let before = picked
        withAnimation(.snappy) { picked = id }
        failed = false
        Task {
            if !(await CloudSync.shared.setSmartVoice(id)) { withAnimation(.snappy) { picked = before; failed = true } }
        }
    }
}

/// Smart help's words, set apart (the website's "Smart help" block). onHero: on the dark Today card.
struct SmartHelpNote: View {
    let text: String
    var onHero = false
    /// What the note is (Today's is your game plan).
    var title = "Smart help"

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(title, systemImage: "sparkles")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(onHero ? HeroInk.mint : Theme.brand)
            Text(text)
                .font(.subheadline)
                .foregroundStyle(onHero ? HeroInk.cream : Color.primary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(onHero ? 0 : 14)
        .background(onHero ? Color.clear : Theme.brand.opacity(0.08), in: .rect(cornerRadius: 18, style: .continuous))
        .transition(.opacity)
    }
}

/// Email and password, the same as on the website.
struct SignInSheet: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var password = ""
    /// Two-step sign-in: asked for only when the account has it on.
    @State private var code = ""
    @State private var needsCode = false
    @State private var site = CloudSync.shared.site
    @State private var working = false
    @State private var error: String?
    @FocusState private var focus: Field?

    private enum Field { case email, password, code }

    private var canSubmit: Bool { email.contains("@") && password.count >= 6 && !working && (!needsCode || code.count == 6) }
    private var siteURL: URL { URL(string: site) ?? URL(string: CloudAPI.defaultSite)! }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        IconBadge(symbol: "person.crop.circle.badge.checkmark", tint: Theme.brand, size: 52)
                        Text("Sign in")
                            .scaledFont(32, weight: .bold, design: .serif)
                            .foregroundStyle(Theme.display)
                        Text("Use the email and password you use on the website.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .listRowBackground(Color.clear)

                Section {
                    TextField("Email", text: $email)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focus, equals: .email)
                        .submitLabel(.next)
                        .onSubmit { focus = .password }
                    SecureField("Password", text: $password)
                        .textContentType(.password)
                        .focused($focus, equals: .password)
                        .submitLabel(.go)
                        .onSubmit { if canSubmit { submit() } }
                    if needsCode {
                        TextField("6-digit code", text: $code)
                            .textContentType(.oneTimeCode)
                            .keyboardType(.numberPad)
                            .font(.title3.monospacedDigit())
                            .focused($focus, equals: .code)
                            .onChange(of: code) { _, new in
                                let digits = String(new.filter(\.isNumber).prefix(6))
                                if digits != new { code = digits }
                            }
                    }
                } footer: {
                    if let error {
                        Label(error, systemImage: "exclamationmark.circle.fill")
                            .font(.footnote)
                            .foregroundStyle(Theme.danger)
                            .padding(.top, 4)
                    }
                }
                .listRowBackground(Theme.surface)

                Section {
                    Button(action: submit) {
                        HStack(spacing: 8) {
                            if working { ProgressView().tint(Theme.onBrand) }
                            Text(working ? "Bringing in your numbers…" : "Sign in")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.brand)
                    .disabled(!canSubmit)
                } footer: {
                    Text("The sample household on this iPhone is replaced by your own numbers. Sign out any time to see it again.")
                        .font(.footnote)
                        .padding(.top, 6)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())

                Section {
                    Link(destination: siteURL.appending(path: "login")) {
                        Label("Forgot your password?", systemImage: "key")
                    }
                    Link(destination: siteURL.appending(path: "login")) {
                        Label("New here? Create your account on the website", systemImage: "person.badge.plus")
                    }
                    DisclosureGroup("Using a test website?") {
                        TextField("Website address", text: $site)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .font(.footnote.monospaced())
                    }
                }
                .font(.subheadline)
                .tint(Theme.brand)
                .listRowBackground(Theme.surface)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .onAppear { focus = .email }
            .interactiveDismissDisabled(working)
        }
    }

    private func submit() {
        guard canSubmit else { return }
        working = true
        error = nil
        focus = nil
        Task {
            do {
                try await CloudSync.shared.signIn(email: email, password: password, code: needsCode ? code : nil, site: site, context: context)
                dismiss()
            } catch CloudError.needsCode {
                // Two-step sign-in is on: show the code box and wait for it.
                withAnimation(.snappy) { needsCode = true }
                working = false
                focus = .code
            } catch CloudError.wrongCode {
                code = ""
                self.error = CloudError.wrongCode.errorDescription
                working = false
                focus = .code
            } catch {
                self.error = (error as? LocalizedError)?.errorDescription ?? "Sign-in didn't work just now. Try again."
            }
            working = false
        }
    }
}

/// Two-step sign-in, set up on the phone: add the key to an authenticator app, then prove it with a code.
struct TwoStepSheet: View {
    let on: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var setup: CloudAPI.TwoStepSetup?
    @State private var code = ""
    @State private var working = false
    @State private var error: String?
    @State private var done = false
    @State private var copied = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        IconBadge(symbol: "lock.shield", tint: Theme.brand, size: 52)
                        Text("Two-step sign-in")
                            .scaledFont(32, weight: .bold, design: .serif)
                            .foregroundStyle(Theme.display)
                        Text(on || done
                             ? "It's on. You'll be asked for a 6-digit code each time you sign in. To turn it off, use Settings on the website."
                             : "A 6-digit code from an authenticator app (Passwords on iPhone, Google Authenticator, 1Password) each time you sign in.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .listRowBackground(Color.clear)

                if !(on || done) {
                    if let setup {
                        Section {
                            if let link = URL(string: setup.uri) {
                                Link(destination: link) { Label("Add to my authenticator app", systemImage: "plus.app") }
                            }
                            Button {
                                UIPasteboard.general.string = setup.secret
                                copied = true
                            } label: {
                                Label(copied ? "Key copied" : "Or copy the key to paste in", systemImage: copied ? "checkmark" : "doc.on.doc")
                            }
                        } header: {
                            Text("1. Add Runway Tomorrow to the app")
                        }
                        .tint(Theme.brand)
                        .listRowBackground(Theme.surface)

                        Section {
                            TextField("6-digit code", text: $code)
                                .textContentType(.oneTimeCode)
                                .keyboardType(.numberPad)
                                .font(.title3.monospacedDigit())
                                .onChange(of: code) { _, new in
                                    let digits = String(new.filter(\.isNumber).prefix(6))
                                    if digits != new { code = digits }
                                }
                        } header: {
                            Text("2. Type the code it shows")
                        } footer: {
                            if let error {
                                Label(error, systemImage: "exclamationmark.circle.fill").font(.footnote).foregroundStyle(Theme.danger)
                            }
                        }
                        .listRowBackground(Theme.surface)
                    }

                    Section {
                        Button(action: next) {
                            HStack(spacing: 8) {
                                if working { ProgressView().tint(Theme.onBrand) }
                                Text(setup == nil ? "Set up" : "Turn on")
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.brand)
                        .disabled(working || (setup != nil && code.count != 6))
                    } footer: {
                        if setup == nil, let error {
                            Label(error, systemImage: "exclamationmark.circle.fill").font(.footnote).foregroundStyle(Theme.danger)
                        }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(on || done ? "Done" : "Close") { dismiss() } }
            }
        }
    }

    private func next() {
        working = true
        error = nil
        Task {
            do {
                if let setup {
                    try await CloudSync.shared.finishTwoStep(setup, code: code)
                    withAnimation(.snappy) { done = true }
                } else {
                    let started = try await CloudSync.shared.startTwoStep()
                    withAnimation(.snappy) { setup = started }
                }
            } catch {
                code = ""
                self.error = (error as? LocalizedError)?.errorDescription ?? "That didn't work just now. Try again."
            }
            working = false
        }
    }
}
