import SwiftUI
import UIKit

/// Who made Vaani and why: the idea in his words, what she does, and the credit.
struct AboutView: View {
    @State private var showingIntro = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 28) {
                    hero
                    vision
                    whatSheDoes
                    CreatorCard().id("creator")
                    Button {
                        showingIntro = true
                    } label: {
                        Label("Show the Introduction", systemImage: "sparkles.rectangle.stack")
                            .font(Theme.sans(15, .semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.glass)
                    .accessibilityHint("The three pages you saw when you first opened Vaani")
                    AboutCredit()
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 40)
            }
            #if DEBUG
            // Screenshots: "-scrollTo creator".
            .task {
                if UserDefaults.standard.string(forKey: "scrollTo") == "creator" {
                    try? await Task.sleep(for: .milliseconds(600))
                    proxy.scrollTo("creator", anchor: .top)
                }
            }
            #endif
        }
        .scrollIndicators(.hidden)
        .background(Backdrop())
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
        .fullScreenCover(isPresented: $showingIntro) {
            IntroView { showingIntro = false }
        }
    }

    private var hero: some View {
        VStack(spacing: 16) {
            Orb(mode: .idle, size: 132)
                .frame(height: 150)
                .accessibilityHidden(true)
            Wordmark(size: 26)
            Text("An assistant you can simply talk to.")
                .font(Theme.sans(17))
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
        }
        .padding(.top, 12)
        .frame(maxWidth: .infinity)
    }

    private var vision: some View {
        Card {
            VStack(alignment: .leading, spacing: 14) {
                Eyebrow(text: "The idea")
                Text("“I wanted an assistant that calls me in the morning instead of an app I have to remember to open.”")
                    .font(Theme.sans(20, .semibold))
                    .foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Vaani is built for the way we actually talk: in English, Hindi or a mix of both. She takes care of the busywork of a day, your calendar, your inbox, reminders, even reaching out to people for you, and she never sends or changes anything until you say yes.")
                    .font(Theme.sans(15))
                    .foregroundStyle(Theme.secondary)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                Text("I build her in the open, on free tiers, to show that one student can ship something real, reliable and trustworthy from end to end. When an early version went quiet without anyone noticing, reliability became the rule: backup models, tests for every scenario, and nothing hidden.")
                    .font(Theme.sans(15))
                    .foregroundStyle(Theme.secondary)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Arpit Kumar Patel")
                    .font(Theme.sans(14, .semibold))
                    .foregroundStyle(Theme.text)
                    .padding(.top, 2)
            }
        }
    }

    private var whatSheDoes: some View {
        Card {
            VStack(alignment: .leading, spacing: 14) {
                Eyebrow(text: "What she does")
                feature("phone.arrow.down.left.fill", "Calls you each morning", "Your day, what needs you, the weather. Ask anything on the call.")
                feature("waveform", "Talks and chats", "Ask by voice or text. Changes are read back and wait for your OK.")
                feature("person.2.fill", "Reaches out for you", "Sends a link by email or WhatsApp; they talk to her in the browser and she reports back.")
                feature("checkmark.shield.fill", "Never acts alone", "Every email and calendar change needs your yes, and can be undone.")
            }
        }
    }

    private func feature(_ symbol: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: symbol)
                .scaledSystemFont(14, .semibold)
                .foregroundStyle(Theme.text)
                .frame(minWidth: 34, minHeight: 34)
                .background(Circle().fill(Theme.raised))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                Text(detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// "Made by": a portrait (a photo once one is added to the asset catalogue as "CreatorPhoto"; initials until then) and links.
struct CreatorCard: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Card {
            VStack(spacing: 16) {
                portrait
                VStack(spacing: 4) {
                    Text("Made by").font(Theme.sans(12, .semibold)).tracking(1.2).foregroundStyle(Theme.tertiary).textCase(.uppercase)
                    Text("Arpit Kumar Patel").font(Theme.sans(22, .semibold)).foregroundStyle(Theme.text)
                    Text("Designer and engineer of Vaani · building AI products end to end")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                        .multilineTextAlignment(.center)
                }
                HStack(spacing: 10) {
                    link("GitHub", "chevron.left.forwardslash.chevron.right", "https://github.com/arpit15006")
                    link("LinkedIn", "person.crop.square", "https://www.linkedin.com/in/arpit-kumar-patel-260238324")
                    link("Website", "globe", "https://arpitkumarpatel.me")
                }
            }
            .frame(maxWidth: .infinity)
        }
    }

    @ViewBuilder private var portrait: some View {
        if let photo = UIImage(named: "CreatorPhoto") {
            Image(uiImage: photo)
                .resizable()
                .scaledToFill()
                .frame(width: 96, height: 96)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(Theme.hairline, lineWidth: 1))
                .accessibilityLabel("Arpit Kumar Patel")
        } else {
            ZStack {
                Circle()
                    .fill(RadialGradient(colors: pearlPortrait ? [Color(white: 1.0), Color(white: 0.88), Color(white: 0.72)] : [Color(white: 0.55), Color(white: 0.18), Color(white: 0.05)], center: UnitPoint(x: 0.3, y: 0.3), startRadius: 2, endRadius: 70))
                Circle().strokeBorder(Theme.live.opacity(0.35), lineWidth: 1)
                Text("AKP")
                    .font(Theme.sans(26, .semibold))
                    .tracking(1)
                    .foregroundStyle(pearlPortrait ? Theme.text : .white)
            }
            .frame(width: 96, height: 96)
            .shadow(color: scheme == .dark ? Theme.live.opacity(0.25) : .black.opacity(0.14), radius: scheme == .dark ? 18 : 12, y: scheme == .dark ? 0 : 6)
            .accessibilityLabel("Arpit Kumar Patel")
        }
    }

    /// Light, option A: a pearl portrait with dark initials; option B keeps the dark one.
    private var pearlPortrait: Bool { scheme == .light && LightArt.current == .a }

    private func link(_ title: String, _ symbol: String, _ url: String) -> some View {
        Link(destination: URL(string: url)!) {
            Label(title, systemImage: symbol)
                .font(Theme.sans(13, .semibold))
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .glassEffect(.regular, in: .capsule)
        }
        .pressable()
    }
}

/// The line at the very bottom: who made it, and which Vaani this is.
struct AboutCredit: View {
    @Environment(\.colorScheme) private var scheme

    static var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "2.1"
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        return b.map { "Vaani \(v) (\($0))" } ?? "Vaani \(v)"
    }

    var body: some View {
        VStack(spacing: 6) {
            HStack(spacing: 6) {
                Circle()
                    .fill(RadialGradient(stops: OrbArt.current(scheme).stops, center: UnitPoint(x: 0.3, y: 0.3), startRadius: 0, endRadius: 6))
                    .overlay(Circle().strokeBorder(scheme == .dark ? .clear : OrbArt.current(scheme).rim, lineWidth: 0.5))
                    .frame(width: 8, height: 8)
                Text(Self.version).font(Theme.sans(12, .semibold)).foregroundStyle(Theme.secondary)
            }
            Text("Designed and built by Arpit Kumar Patel · © 2026")
                .font(Theme.sans(12))
                .foregroundStyle(Theme.tertiary)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}
