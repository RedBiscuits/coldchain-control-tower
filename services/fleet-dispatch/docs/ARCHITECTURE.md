# Cold-Chain Fleet Telemetry & Geo-Dispatch Architecture

## Overview
`fleet-telemetry-dispatch-engine` is a standalone pharmaceutical & bio-logistics cold-chain fleet management, Arrhenius Mean Kinetic Temperature (MKT) stability engine, and Haversine geo-spatial dispatch service.

## Domain Invariants
1. **Integer Milli-Celsius Precision:** All thermal thresholds, sensor readings, and Mean Kinetic Temperature (MKT) calculations are stored and evaluated in integer milli-Celsius (`1°C = 1000 m°C`) to prevent floating-point drift across stability audits.
2. **Thermal Zone Segregation:**
   - `FROZEN_MINUS_20C`: `-25,000 m°C` to `-18,000 m°C`
   - `CHILLED_2_TO_8C`: `+2,000 m°C` to `+8,000 m°C`
   - `AMBIENT_15_TO_25C`: `+15,000 m°C` to `+25,000 m°C`
3. **Critical Excursion Quarantine:** Any sensor reading deviating by `>= 5,000 m°C` (`5°C`) outside the vehicle's supported thermal zone triggers a `CRITICAL` excursion, transitions the vehicle to `QUARANTINED_THERMAL`, and emits a `VEHICLE_QUARANTINED_THERMAL` outbox event.
4. **Multi-Constraint Dispatch Scoring:** `GeoRoutingEngine.evaluateVehicleCandidate` enforces:
   - Exact cold-chain zone match
   - Remaining weight (`kg`) and volume (`L`) capacity
   - Fuel range covering `totalMissionDistanceMeters * 1.20` (20% safety reserve)
   - Remaining driver shift minutes covering road-tortuosity adjusted travel time + 15-minute loading buffer
   - Projected arrival before `sla_deadline_at`
5. **Optimistic Capacity Reservation:** `DispatchService.assignOptimalVehicle` updates `vehicles` using `WHERE id = $1 AND version = $4` to prevent concurrent dispatchers from over-allocating vehicle payload.
