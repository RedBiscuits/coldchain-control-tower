# Live Cold-Chain Bio-Logistics Control Tower & Freight Exchange

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE.md)

A deterministic multi-agent cold-chain city traffic simulator (`50+` refrigerated trucks), Arrhenius Mean Kinetic Temperature (MKT) dispatch engine, carrier freight-bidding exchange, ZATCA Phase 2 freight billing suite, and double-entry carrier escrow ledger.

## Monorepo Architecture

- **`services/city-sim-core`** — Seeded deterministic road-graph and tick-based 52-truck fleet simulator with dynamic traffic congestion, refrigeration compressor fault injection, SHA-256 replay checksums, and carrier freight-bidding auction selection.
- **`services/fleet-dispatch`** — Cold-chain telemetry, Arrhenius MKT thermal stability auditing, Haversine/CVRPTW routing, and emergency re-dispatch.
- **`services/zatca-tax`** — Commercial freight tax invoices (`388`), spoilage credit notes (`381`), and emergency relay debit notes (`383`) with `ICV`/`PIH` chaining and ECDSA signing.
- **`services/wallet-ledger`** — Carrier escrow holds, freight settlement journals, and spoilage penalty accounting.
- **`services/invitation-service`** — Multi-channel driver, dispatcher, and client excursion/handoff notifications.
- **`apps/control-tower`** — Live 2D SVG dispatch map displaying moving refrigerated trucks, cabin temperatures, fault triggers, and simulation state checksums.

## Offline Verification

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

## License

Licensed under the [MIT License](./LICENSE.md).
