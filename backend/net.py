"""Which addresses the server may open for someone else (SSRF protection)."""
from __future__ import annotations

import asyncio
import ipaddress
import socket
from typing import List, Union

Address = Union[ipaddress.IPv4Address, ipaddress.IPv6Address]


async def find_addresses(host: str, port: int) -> List[Address]:
    """Every address of a host, or [] if there is none."""
    try:
        found = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        return [ipaddress.ip_address(entry[4][0]) for entry in found]
    except (OSError, ValueError):
        return []


def is_public(address: Address) -> bool:
    mapped = getattr(address, "ipv4_mapped", None)
    return (mapped or address).is_global and not address.is_multicast


async def is_public_host(host: str, port: int) -> bool:
    addresses = await find_addresses(host, port)
    return bool(addresses) and all(is_public(a) for a in addresses)
