//! Where a window of the shell may go (TAU-05).
//!
//! A window shows the page of the hub and nothing else: the origin `http://127.0.0.1:<port>` of the hub it was opened
//! on. A link to a site on the web (`http`, `https`) goes to the browser of the system instead, and a link to write to
//! a person (`mailto:`, `tel:`, the contacts of a meeting) to the program of the system for it, after the checks below;
//! everything else (`file:`, `javascript:`, `data:`, another port of this machine, a name for it) goes nowhere.
//! The decision is made here, in Rust, on the address the webview names; the page sends nothing to the shell.

use url::Url;

/// Longest address that is handed to the browser of the system.
const MAX_EXTERNAL: usize = 2048;

/// What a window does with an address it is asked to go to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Nav {
    /// The page of the hub (or the empty page a new window starts on): the window goes there.
    Stay,
    /// A site on the web, or an address to write to: the system opens it (the browser, the mail program), the window
    /// stays where it is.
    Browser(String),
    /// Nowhere.
    Refuse,
}

/// The origin of the hub on `port`, as the address of the window `main` starts with (`http://127.0.0.1:<port>/`).
#[must_use]
pub fn hub_origin(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// Where `url` goes in a window on the hub at `port`.
#[must_use]
pub fn decide(url: &Url, port: u16) -> Nav {
    if is_hub(url, port) || url.as_str() == "about:blank" {
        return Nav::Stay;
    }
    match external(url) {
        Some(link) => Nav::Browser(link),
        None => Nav::Refuse,
    }
}

/// A window the page opened: it starts empty (`about:blank`) and is either filled with a page of the hub or sent on by
/// the page (`window.open('', '_blank')`, then `location.replace(...)`: the dashboard of ai-desktop on its own port,
/// `AgentDialog.svelte`).
#[derive(Debug, Default)]
pub struct Opened {
    on_hub: bool,
}

impl Opened {
    /// Where `url` goes in this window, and whether the window closes. Once on the hub it is a window like `main`
    /// ([`decide`]). Before that, a first address that is not the hub's goes to the system and the window closes: a
    /// site on the web or an address to write to, and also a page of another program on this machine (`http` to the
    /// loopback address on another port: the page of the hub sends its own tab there, as in a browser; inside a window
    /// of the shell it would be refused and leave it empty). Anything else closes the empty window.
    pub fn go(&mut self, url: &Url, port: u16) -> (Nav, bool) {
        if self.on_hub {
            return (decide(url, port), false);
        }
        if url.as_str() == "about:blank" {
            return (Nav::Stay, false);
        }
        match decide(url, port) {
            Nav::Stay => {
                self.on_hub = true;
                (Nav::Stay, false)
            }
            Nav::Browser(link) => (Nav::Browser(link), true),
            Nav::Refuse => (another_program(url).map_or(Nav::Refuse, Nav::Browser), true),
        }
    }
}

/// The text of `url` if it is the page of another program on this machine: `http` or `https` to the loopback address
/// with a port, nobody in it, plain. On Linux and macOS without the one-time ticket of its fragment (`without_ticket`).
fn another_program(url: &Url) -> Option<String> {
    another_program_on(url, cfg!(windows))
}

/// [`another_program`] for a system where `windows` says that other accounts cannot read a command line.
fn another_program_on(url: &Url, windows: bool) -> Option<String> {
    let loopback = match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        Some(url::Host::Domain(name)) => name.eq_ignore_ascii_case("localhost"),
        None => false,
    };
    let fits = matches!(url.scheme(), "http" | "https")
        && loopback
        && url.port().is_some()
        && url.username().is_empty()
        && url.password().is_none();
    if !fits {
        return None;
    }
    if windows {
        plain(url)
    } else {
        plain(&without_ticket(url))
    }
}

/// `url` without the `ticket=` part of its fragment (`#job=<id>&ticket=<hex>` is `#job=<id>`): the one-time ticket that
/// signs the dashboard of ai-desktop in. The system browser gets the address as an argument, and on Linux and macOS
/// other accounts read the command line of a program; the dashboard then says "not signed in" and names its console link.
fn without_ticket(url: &Url) -> Url {
    let mut out = url.clone();
    let Some(fragment) = url.fragment() else {
        return out;
    };
    let kept: Vec<&str> = fragment
        .split('&')
        .filter(|part| !part.starts_with("ticket="))
        .collect();
    let rest = kept.join("&");
    out.set_fragment(if rest.is_empty() { None } else { Some(&rest) });
    out
}

/// Is `url` on the origin of the hub: `http`, the loopback address by number, the hub's port, nobody in it.
fn is_hub(url: &Url, port: u16) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(port)
        && url.username().is_empty()
        && url.password().is_none()
}

/// The text of `url` for the system, if it is one it may open: a site on the web ([`on_the_web`]), an address to mail
/// (`mailto:` and a path), a number to call (`tel:`, an optional `+` and digits). Of a sane length, and nothing in it a
/// program could read as a second argument.
fn external(url: &Url) -> Option<String> {
    let fits = match url.scheme() {
        "http" | "https" => on_the_web(url),
        "mailto" => url.cannot_be_a_base() && !url.path().is_empty(),
        "tel" => {
            let number = url.path().strip_prefix('+').unwrap_or(url.path());
            url.query().is_none()
                && url.fragment().is_none()
                && !number.is_empty()
                && number.bytes().all(|b| b.is_ascii_digit())
        }
        _ => false,
    };
    if !fits {
        return None;
    }
    plain(url)
}

/// The text of `url`, if it is of a sane length and holds nothing a program could read as a second argument.
fn plain(url: &Url) -> Option<String> {
    let text = url.as_str();
    // `Url` writes its text percent-encoded: a space, a quote or a control character in it is a bug, not a link.
    let plain = text.len() <= MAX_EXTERNAL
        && text
            .bytes()
            .all(|b| b.is_ascii_graphic() && b != b'"' && b != b'\\');
    plain.then(|| text.to_owned())
}

/// A site on the web: a host that is a name with a dot or an address that is not this machine's or its network's, no
/// user or password in it.
fn on_the_web(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host() else {
        return false;
    };
    let local = match host {
        url::Host::Domain(name) => {
            // a name may end in the dot of the root (`localhost.` is localhost)
            let name = name.to_ascii_lowercase();
            let name = name.strip_suffix('.').unwrap_or(&name);
            name == "localhost" || name.ends_with(".localhost") || !name.contains('.')
        }
        url::Host::Ipv4(ip) => local_v4(ip),
        url::Host::Ipv6(ip) => {
            let first = ip.segments()[0];
            ip.is_loopback()
                || ip.is_unspecified()
                // unique local fc00::/7 and link-local fe80::/10, as the private and link-local ranges of IPv4
                || first & 0xfe00 == 0xfc00
                || first & 0xffc0 == 0xfe80
                // an IPv4 address written as IPv6 (`::ffff:127.0.0.1`, `::7f00:1`) is that address, and so is the one a
                // NAT64 gateway reaches by 64:ff9b::/96
                || ip.to_ipv4().is_some_and(local_v4)
                || (ip.segments()[..6] == [0x64, 0xff9b, 0, 0, 0, 0] && local_v4(nat64(ip)))
        }
    };
    !local
}

/// An IPv4 address of this machine or of the network it is in, the shared space of a carrier or a tailnet
/// (100.64.0.0/10) included.
fn local_v4(ip: std::net::Ipv4Addr) -> bool {
    let [first, second, ..] = ip.octets();
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_private()
        || ip.is_link_local()
        || (first == 100 && second & 0xc0 == 64)
}

/// The IPv4 address in the last 32 bits of an IPv6 address (64:ff9b::/96).
fn nat64(ip: std::net::Ipv6Addr) -> std::net::Ipv4Addr {
    let [.., a, b, c, d] = ip.octets();
    std::net::Ipv4Addr::new(a, b, c, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> Nav {
        decide(&Url::parse(text).unwrap(), 17615)
    }

    #[test]
    fn the_page_of_the_hub_stays_in_the_window() {
        assert_eq!(at("http://127.0.0.1:17615/"), Nav::Stay);
        assert_eq!(at("http://127.0.0.1:17615/#view=list&open=a/b"), Nav::Stay);
        assert_eq!(at("http://127.0.0.1:17615/m/"), Nav::Stay);
        assert_eq!(at("about:blank"), Nav::Stay);
    }

    #[test]
    fn the_ticket_of_the_dashboard_stays_off_the_command_line_of_the_browser_except_on_windows() {
        let dashboard = Url::parse("http://127.0.0.1:47820/#job=a%2Fb&ticket=0a1b2c").unwrap();
        assert_eq!(
            another_program_on(&dashboard, false),
            Some("http://127.0.0.1:47820/#job=a%2Fb".to_owned())
        );
        assert_eq!(
            another_program_on(&dashboard, true),
            Some("http://127.0.0.1:47820/#job=a%2Fb&ticket=0a1b2c".to_owned())
        );
        let only = Url::parse("http://127.0.0.1:47820/#ticket=0a1b2c").unwrap();
        assert_eq!(
            another_program_on(&only, false),
            Some("http://127.0.0.1:47820/".to_owned())
        );
        let none = Url::parse("http://127.0.0.1:47820/#job=x").unwrap();
        assert_eq!(
            another_program_on(&none, false),
            Some("http://127.0.0.1:47820/#job=x".to_owned())
        );
    }

    #[test]
    fn a_site_on_the_web_goes_to_the_browser() {
        assert_eq!(
            at("https://github.com/WKDSteve/tasks-desktop"),
            Nav::Browser("https://github.com/WKDSteve/tasks-desktop".to_owned())
        );
        assert_eq!(
            at("http://example.org/a?b=c#d"),
            Nav::Browser("http://example.org/a?b=c#d".to_owned())
        );
        // what the parser makes of a space is percent-encoded, and that is passed on as such
        assert_eq!(
            at("https://example.org/a b"),
            Nav::Browser("https://example.org/a%20b".to_owned())
        );
    }

    #[test]
    fn another_port_or_name_of_this_machine_goes_nowhere() {
        for text in [
            "http://127.0.0.1:17616/",
            "http://127.0.0.1/",
            "https://127.0.0.1:17615/",
            "http://localhost:17615/",
            "http://app.localhost/",
            "http://[::1]:17615/",
            "http://[::ffff:127.0.0.1]:17615/",
            "http://[::ffff:192.168.1.10]/",
            "http://[fd12:3456::1]/",
            "http://[fe80::1]/",
            "http://0.0.0.0:17615/",
            "http://192.168.1.10/",
            "http://10.0.0.1/",
            "http://169.254.1.1/",
            "http://intranet/",
            "http://user@127.0.0.1:17615/",
            "http://localhost.:17615/",
            "http://[::7f00:1]/",
            "http://[64:ff9b::7f00:1]/",
            "http://[64:ff9b::c0a8:10a]/",
            "http://100.64.0.1/",
            "http://100.127.255.254/",
        ] {
            assert_eq!(at(text), Nav::Refuse, "{text}");
        }
        // just outside the shared space, and a public address through NAT64, are on the web
        assert_eq!(
            at("http://100.128.0.1/"),
            Nav::Browser("http://100.128.0.1/".to_owned())
        );
        assert_eq!(
            at("http://[64:ff9b::808:808]/"),
            Nav::Browser("http://[64:ff9b::808:808]/".to_owned())
        );
        // a public IPv6 address is a site on the web
        assert_eq!(
            at("http://[2001:db8::1]/"),
            Nav::Browser("http://[2001:db8::1]/".to_owned())
        );
    }

    #[test]
    fn other_schemes_and_people_in_the_address_go_nowhere() {
        for text in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "data:text/html,<b>x</b>",
            "ms-settings:privacy",
            "ftp://example.org/",
            "https://user:secret@example.org/",
            "https://user@example.org/",
        ] {
            assert_eq!(at(text), Nav::Refuse, "{text}");
        }
    }

    #[test]
    fn an_address_to_write_to_goes_to_the_system() {
        assert_eq!(
            at("mailto:anna@example.org"),
            Nav::Browser("mailto:anna@example.org".to_owned())
        );
        assert_eq!(at("tel:+4312345"), Nav::Browser("tel:+4312345".to_owned()));
        assert_eq!(at("tel:0664123"), Nav::Browser("tel:0664123".to_owned()));
        for text in [
            "mailto:",
            "tel:",
            "tel:+",
            "tel:12-34",
            "tel:123?x=1",
            "tel:12;ext=3",
        ] {
            assert_eq!(at(text), Nav::Refuse, "{text}");
        }
    }

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn an_empty_window_sent_to_another_program_hands_it_to_the_browser_and_closes() {
        // AgentDialog.svelte: window.open('', '_blank'), then location.replace on the dashboard of ai-desktop
        let mut opened = Opened::default();
        assert_eq!(opened.go(&url("about:blank"), 17615), (Nav::Stay, false));
        let dashboard = "http://127.0.0.1:47820/#job=tasks-desktop%2Fa";
        assert_eq!(
            opened.go(&url(dashboard), 17615),
            (Nav::Browser(dashboard.to_owned()), true)
        );
        // a site on the web as the first page goes to the browser too, and the empty window closes
        assert_eq!(
            Opened::default().go(&url("https://example.org/"), 17615),
            (Nav::Browser("https://example.org/".to_owned()), true)
        );
        // what is no program on this machine closes the empty window and goes nowhere
        for text in [
            "file:///C:/x",
            "http://127.0.0.1/",
            "http://user@127.0.0.1:47820/",
            "http://192.168.1.10:47820/",
        ] {
            assert_eq!(
                Opened::default().go(&url(text), 17615),
                (Nav::Refuse, true),
                "{text}"
            );
        }
    }

    #[test]
    fn a_window_on_the_hub_keeps_the_rules_of_main() {
        let mut opened = Opened::default();
        assert_eq!(opened.go(&url("about:blank"), 17615), (Nav::Stay, false));
        assert_eq!(
            opened.go(&url("http://127.0.0.1:17615/#view=list"), 17615),
            (Nav::Stay, false)
        );
        // once on the hub, another program of this machine goes nowhere, as in main
        assert_eq!(
            opened.go(&url("http://127.0.0.1:47820/"), 17615),
            (Nav::Refuse, false)
        );
        assert_eq!(opened.go(&url("about:blank"), 17615), (Nav::Stay, false));
    }

    #[test]
    fn an_address_that_is_too_long_goes_nowhere() {
        let long = format!("https://example.org/{}", "a".repeat(MAX_EXTERNAL));
        assert_eq!(at(&long), Nav::Refuse);
    }
}
