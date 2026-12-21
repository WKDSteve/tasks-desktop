//! The addresses of this PC in the local network, for the calendar address (`crate::time_feed`) the person may open to
//! it. Private IPv4 addresses only (RFC 1918): a public one would be reachable from the internet, and `0.0.0.0` is every
//! network the PC is ever in, so neither is ever offered or taken.

use std::net::{IpAddr, Ipv4Addr};

use serde::Serialize;

/// An address the person can choose, with the name the system gives its network card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NetAddress {
    pub address: Ipv4Addr,
    pub name: String,
}

/// The longest name shown, in characters.
const MAX_NAME: usize = 60;

/// Of all addresses of the cards those of a local network, each once, in a fixed order.
fn local(all: impl IntoIterator<Item = (IpAddr, String)>) -> Vec<NetAddress> {
    let mut found: Vec<NetAddress> = all
        .into_iter()
        .filter_map(|(ip, name)| match ip {
            IpAddr::V4(address) if address.is_private() => Some(NetAddress {
                address,
                name: name
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(MAX_NAME)
                    .collect(),
            }),
            _ => None,
        })
        .collect();
    found.sort_by_key(|a| a.address);
    found.dedup_by_key(|a| a.address);
    found
}

/// The addresses of this PC in local networks now; none: no network, or the system does not say. Blocking.
#[must_use]
pub fn addresses() -> Vec<NetAddress> {
    if_addrs::get_if_addrs().map_or_else(
        |_| Vec::new(),
        |all| local(all.into_iter().map(|i| (i.ip(), i.name))),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_addresses_of_a_local_network_are_offered_each_once() {
        let all = [
            "192.168.1.5",
            "0.0.0.0",
            "127.0.0.1",
            "169.254.3.4",
            "8.8.8.8",
            "100.114.1.2",
            "172.32.0.1",
            "172.16.0.9",
            "10.0.0.7",
            "192.168.1.5",
            "::1",
            "fe80::1",
            "2001:db8::1",
        ]
        .map(|ip| (ip.parse().unwrap(), "card".to_owned()));
        let found: Vec<_> = local(all).iter().map(|a| a.address.to_string()).collect();
        assert_eq!(found, ["10.0.0.7", "172.16.0.9", "192.168.1.5"]);
    }
}
