//! The addresses of this PC in the local network, for the calendar address (`crate::time_feed`) the person may open to
//! it. Private IPv4 addresses only (RFC 1918): a public one would be reachable from the internet, and `0.0.0.0` is every
//! network the PC is ever in, so neither is ever offered or taken.
//!
//! An address alone does not name a network: `192.168.1.5` is to be had in every second one. What tells networks apart
//! here is their router, by its address and its hardware address, as the system knows it from its own traffic (where it
//! does not, Windows asks the router, and nobody else). That needs no right and no scan. A network that has no router, or
//! one that does not say who it is, is **not** recognised, and whoever asks takes it for a strange one.

use std::net::Ipv4Addr;

use serde::Serialize;

/// An address the person can choose, with the name the system gives its network card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NetAddress {
    pub address: Ipv4Addr,
    pub name: String,
    /// What tells the network of this address from others; none: it is not recognised. Never for the page: the hardware
    /// address of a router names a place.
    #[serde(skip)]
    pub network: Option<String>,
}

/// What a card says: an address, its name, and its router.
type Card = (Ipv4Addr, String, Option<(Ipv4Addr, [u8; 6])>);

/// The first bytes of hardware addresses that routers of many networks share (VRRP and CARP, HSRP 1 and 2, GLBP): they
/// name a role, not a router.
const SHARED: [&[u8]; 4] = [
    &[0x00, 0x00, 0x5e],
    &[0x00, 0x00, 0x0c, 0x07, 0xac],
    &[0x00, 0x00, 0x0c, 0x9f],
    &[0x00, 0x07, 0xb4],
];

/// The network behind the router `ip` with the hardware address `mac`; none: that address names no one router.
fn network(ip: Ipv4Addr, mac: [u8; 6]) -> Option<String> {
    let of_a_group = mac[0] & 1 == 1;
    if mac == [0; 6] || of_a_group || SHARED.iter().any(|s| mac.starts_with(s)) {
        return None;
    }
    let hex: Vec<String> = mac.iter().map(|b| format!("{b:02x}")).collect();
    Some(format!("{ip} {}", hex.join(":")))
}

/// The longest name shown, in characters.
const MAX_NAME: usize = 60;

/// Of all addresses of the cards those of a local network, each once, in a fixed order.
fn local(all: impl IntoIterator<Item = Card>) -> Vec<NetAddress> {
    let mut found: Vec<NetAddress> = all
        .into_iter()
        .filter(|(address, _, _)| address.is_private())
        .map(|(address, name, router)| NetAddress {
            address,
            name: name
                .chars()
                .filter(|c| !c.is_control())
                .take(MAX_NAME)
                .collect(),
            network: router.and_then(|(ip, mac)| network(ip, mac)),
        })
        .collect();
    found.sort_by_key(|a| a.address);
    found.dedup_by_key(|a| a.address);
    found
}

/// The addresses of this PC in local networks now; none: no network, or the system does not say. Blocking, for some
/// seconds where a router does not answer.
#[must_use]
pub fn addresses() -> Vec<NetAddress> {
    let cards = netdev::get_interfaces().into_iter().flat_map(|card| {
        let router = card
            .gateway
            .and_then(|g| Some((*g.ipv4.first()?, g.mac_addr.octets())));
        let name = card.friendly_name.unwrap_or(card.name);
        card.ipv4
            .into_iter()
            .map(move |net| (net.addr(), name.clone(), router))
    });
    local(cards)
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
        ]
        .map(|ip| (ip.parse().unwrap(), "card".to_owned(), None));
        let found: Vec<_> = local(all).iter().map(|a| a.address.to_string()).collect();
        assert_eq!(found, ["10.0.0.7", "172.16.0.9", "192.168.1.5"]);
    }

    /// The same address behind another router is another network; without a router of its own it is none that is known.
    #[test]
    fn a_network_is_known_by_its_router_and_not_by_the_address() {
        let of = |router: Option<[u8; 6]>| {
            let gate = Ipv4Addr::new(192, 168, 1, 1);
            let card = (
                Ipv4Addr::new(192, 168, 1, 5),
                "card".to_owned(),
                router.map(|mac| (gate, mac)),
            );
            local([card]).remove(0)
        };
        let home = of(Some([0x3c, 0xa6, 0x2f, 1, 2, 3]));
        assert_eq!(
            home.network.as_deref(),
            Some("192.168.1.1 3c:a6:2f:01:02:03")
        );
        assert_ne!(home.network, of(Some([0x3c, 0xa6, 0x2f, 1, 2, 4])).network);
        assert!(!serde_json::to_string(&home).unwrap().contains("3c:a6"));
        for nobody in [
            None,
            Some([0; 6]),
            Some([0xff; 6]),
            Some([0x00, 0x00, 0x5e, 0x00, 0x01, 0x07]),
            Some([0x00, 0x00, 0x0c, 0x07, 0xac, 0x01]),
            Some([0x00, 0x00, 0x0c, 0x9f, 0xf1, 0x01]),
            Some([0x00, 0x07, 0xb4, 0x00, 0x01, 0x01]),
        ] {
            assert_eq!(of(nobody).network, None, "{nobody:?}");
        }
    }
}
