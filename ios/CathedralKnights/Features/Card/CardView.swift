#if os(iOS)
import PassKit
#endif
import SwiftUI

/// Membership card: sign in with member number + last name, see the card in-app (works offline),
/// and add the signed Council (and Assembly, for 4th degree) cards to Apple Wallet.
struct CardView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        TabStack {
            Group {
                if let member = model.member, model.isSignedIn {
                    MemberCardScreen(member: member)
                } else {
                    SignInView()
                }
            }
            .navigationTitle("Membership Card")
        }
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @State private var memberNumber = ""
    @State private var lastName = ""
    @State private var busy = false
    @State private var error: APIError?
    @State private var safariURL: URL?
    @FocusState private var focused: Bool

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Image(systemName: "person.text.rectangle.fill").font(.largeTitle).foregroundStyle(Theme.navy)
                    Text(Platform.isMac ? "See your membership card" : "Add your card to Apple Wallet").font(.title3.bold())
                    Text(Platform.isMac
                         ? "Enter your member number and last name as the Council has them. Members whose dues are current see their Council card here, and Sir Knights of the 4th Degree also see their Assembly card. If your dues are behind, you can still sign in to see them. Apple Wallet cards are added from the app on iPhone."
                         : "Enter your member number and last name as the Council has them. Members whose dues are current get their Council card, and Sir Knights of the 4th Degree also get their Assembly card. If your dues are behind, you can still sign in to see them.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(.vertical, 6)
            }
            Section {
                TextField("Member number", text: $memberNumber)
                    .numberKeyboard()
                    .focused($focused)
                TextField("Last name", text: $lastName)
                    .wordCapitalization()
            } footer: {
                Text("Your member number is on the membership card the Council emails you each year as a PDF (or your printed card, if you asked for one). The Financial Secretary can also look it up for you.")
            }
            if let error {
                Section {
                    Label(error.localizedDescription, systemImage: error.isDuesUnpaid ? "creditcard.trianglebadge.exclamationmark" : "exclamationmark.triangle")
                        .foregroundStyle(Theme.red)
                    if let dues = error.duesURL ?? (error.isDuesUnpaid ? model.config?.links.dues : nil) {
                        Button("Pay Dues Online") { safariURL = dues }
                    }
                }
            }
            Section {
                Button {
                    Task { await signIn() }
                } label: {
                    HStack { Spacer(); if busy { ProgressView() } else { Text("Get My Card").bold() }; Spacer() }
                }
                .disabled(memberNumber.filter(\.isNumber).count < 5 || lastName.isEmpty || busy)
            }
        }
        .safariSheet(item: $safariURL)
    }

    private func signIn() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await model.signIn(memberNumber: memberNumber, lastName: lastName.trimmingCharacters(in: .whitespaces))
        } catch let e as APIError {
            error = e
        } catch {
            self.error = .server(status: 0, code: "unknown", message: error.localizedDescription, duesURL: nil)
        }
    }
}

struct MemberCardScreen: View {
    @Environment(AppModel.self) private var model
    let member: MemberProfile
    @State private var page: PassKind = .council
    #if os(iOS)
    @State private var passes: [PKPass] = []
    @State private var inWallet: [PKPass] = []
    @State private var loading = false
    @State private var walletError: String?
    #endif
    @State private var safariURL: URL?
    @State private var confirmSignOut = false

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                // A member who's behind gets no card until he pays or taps "I just paid my dues".
                if member.cardOnHold {
                    CardHoldPanel(member: member) { safariURL = model.config?.links.dues }
                        .frame(maxWidth: 460)
                        .padding(.horizontal)
                } else {
                    cards
                }

                status

                walletSection

                Button("Sign Out", role: .destructive) { confirmSignOut = true }
                    .padding(.top, 8)
            }
            .padding(.vertical)
        }
        .refreshable { await model.refreshMember(); refreshWalletState() }
        .task { refreshWalletState() }
        #if os(macOS)
        .toolbar {
            ToolbarItem(placement: .trailingBar) {
                Button { Task { await model.refreshMember() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
            }
        }
        #endif
        .safariSheet(item: $safariURL)
        .confirmationDialog("Sign out of your membership card?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign Out", role: .destructive) { Task { await model.signOut() } }
        } message: {
            Text("Cards already in Apple Wallet stay there.")
        }
    }

    /// The cards, side by side as Wallet shows them: swiped on iPhone and iPad, one under the other on the Mac.
    @ViewBuilder private var cards: some View {
        let supremeKnight = model.config?.council.supremeKnight ?? "Patrick E. Kelly"
        #if os(iOS)
        TabView(selection: $page) {
            ForEach(member.passes, id: \.self) { kind in
                MemberCardFace(member: member, kind: kind, supremeKnight: supremeKnight)
                    .padding(.horizontal)
                    .tag(kind)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: member.passes.count > 1 ? .always : .never))
        .indexViewStyle(.page(backgroundDisplayMode: .always))
        .frame(height: 300)
        #else
        VStack(spacing: 18) {
            ForEach(member.passes, id: \.self) { kind in
                MemberCardFace(member: member, kind: kind, supremeKnight: supremeKnight)
            }
        }
        .frame(maxWidth: 460)
        .padding(.horizontal)
        #endif
    }

    private var status: some View {
        HStack(spacing: 8) {
            Image(systemName: member.duesCurrent ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                .foregroundStyle(member.duesCurrent ? .green : Theme.red)
            Text(member.paymentBeingRecorded
                 ? "Good until \(member.validUntil.formatted(date: .abbreviated, time: .omitted)) while your payment is recorded"
                 : member.duesCurrent
                 ? "In good standing · \(member.degreeTitle) Degree"
                 : "Dues paid through \(String(member.duesPaidThrough))")
                .font(.subheadline.weight(.semibold))
        }
    }

    #if os(macOS)
    private var walletSection: some View {
        Label("To add your card to Apple Wallet, open Cathedral Knights on your iPhone.", systemImage: "wallet.pass")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal)
    }

    private func refreshWalletState() {}
    #else
    @ViewBuilder private var walletSection: some View {
        VStack(spacing: 10) {
            let missing = member.passes.count - inWallet.count
            if missing <= 0, let pass = inWallet.first {
                Button {
                    if let url = pass.passURL { Platform.open(url) }
                } label: {
                    Label("View in Apple Wallet", systemImage: "wallet.pass.fill").frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .padding(.horizontal)
                Text("Your card updates itself in Wallet when your dues are recorded.")
                    .font(.caption).foregroundStyle(.secondary)
            } else if member.duesCurrent, model.config?.walletEnabled != false {
                if passes.isEmpty {
                    Button {
                        Task { await loadPasses() }
                    } label: {
                        HStack { if loading { ProgressView() }; Text(loading ? "Preparing your card…" : "Prepare Apple Wallet card") }
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.black)
                    .disabled(loading)
                    .padding(.horizontal)
                } else {
                    AddPassToWalletButton(passes) { added in
                        if added { refreshWalletState() }
                    }
                    .addPassToWalletButtonStyle(.black)
                    .frame(height: 50)
                    .padding(.horizontal)
                }
                if member.isFourthDegree {
                    Text("Adds both your Council card and your 4th Degree Assembly card.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if let walletError {
                Text(walletError).font(.footnote).foregroundStyle(Theme.red).padding(.horizontal)
            }
        }
    }

    private func refreshWalletState() {
        inWallet = model.walletPasses()
    }

    private func loadPasses() async {
        loading = true
        walletError = nil
        defer { loading = false }
        do {
            passes = try await model.downloadPasses()
        } catch {
            walletError = error.localizedDescription
        }
    }
    #endif
}

/// In-app rendering of the card, matching the Wallet pass layout.
struct MemberCardFace: View {
    let member: MemberProfile
    let kind: PassKind
    let supremeKnight: String

    private var background: Color { kind == .assembly ? Theme.assemblyCard : Theme.councilCard }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Knights of Columbus").font(.headline)
            HStack(alignment: .top) {
                field(member.cardLabel(for: kind), member.name, big: true)
                Spacer()
                Image(kind == .assembly ? "EmblemAssembly" : "EmblemCouncil")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 64, height: 64)
                    .accessibilityHidden(true)
            }
            HStack {
                field("MEMBER NO", member.memberNumber)
                Spacer()
                field(kind == .assembly ? "ASSEMBLY NO" : "COUNCIL NO",
                      kind == .assembly ? member.assemblyNumber ?? "" : member.councilNumber, trailing: true)
            }
            HStack {
                field("DUES PAID TO", "December 31, \(String(member.duesPaidThrough))")
                Spacer()
                field("SUPREME KNIGHT", supremeKnight, trailing: true)
            }
        }
        .foregroundStyle(.black)
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(background, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(.black.opacity(0.08)))
        .shadow(color: .black.opacity(0.15), radius: 10, y: 4)
        .accessibilityElement(children: .combine)
    }

    private func field(_ label: String, _ value: String, big: Bool = false, trailing: Bool = false) -> some View {
        VStack(alignment: trailing ? .trailing : .leading, spacing: 2) {
            Text(label).font(.system(.caption, design: .monospaced).weight(.semibold)).foregroundStyle(Theme.cardLabel)
            Text(value).font(big ? .title.weight(.regular) : .title3).lineLimit(2).minimumScaleFactor(0.7)
        }
    }
}
