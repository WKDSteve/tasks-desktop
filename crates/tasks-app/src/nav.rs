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
            let name = name.to_ascii_lowercase();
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
                // an IPv4 address written as IPv6 (`::ffff:127.0.0.1`) is that address
                || ip.to_ipv4_mapped().is_some_and(local_v4)
        }
    };
    !local
}

/// An IPv4 address of this machine or of the network it is in.
fn local_v4(ip: std::net::Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_unspecified() || ip.is_private() || ip.is_link_local()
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
        ] {
            assert_eq!(at(text), Nav::Refuse, "{text}");
        }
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

    #[test]
    fn an_address_that_is_too_long_goes_nowhere() {
        let long = format!("https://example.org/{}", "a".repeat(MAX_EXTERNAL));
        assert_eq!(at(&long), Nav::Refuse);
    }
}
