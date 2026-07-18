# Physics conventions

This document defines the contracts shared by the simulator, planners, ephemeris sources, and browser client.

## Units and epoch

Public physics APIs use SI units:

- position: metres
- velocity and impulse magnitude: metres per second
- acceleration: metres per second squared
- thrust: newtons
- mass: kilograms
- time and specific impulse: seconds

Simulation epochs are TT seconds since the J2000 Julian-date epoch. UTC conversion includes the repository's leap-second table; TDB conversion is an approximation. SPICE ET samples are converted to TT before being labelled or emitted.

## Ephemeris reference

Validated table and network data use this reference contract:

- frame: `ECLIPJ2000`
- observer/origin: `SUN`
- time scale: `TT`
- primary-planet targets: planetary-system barycenters
- natural-satellite targets: individual body centers

Sampled SPICE positions and velocities are stored as kilometres and kilometres per second, then converted to SI units at the provider boundary. Exact endpoint samples are supported. Requests before the first sample or after the last sample return no result; the provider does not clamp or extrapolate.

The asynchronous ephemeris pipeline evaluates sources in priority order for each body and resolves requested bodies concurrently. A propagation step itself is synchronous, so a `SpiceTableProvider` can be adapted with `createBodyStateProvider()` after its data is loaded and validated.

The built-in analytical dynamics provider has an additional, explicit contract. `getBodyCenterStateAtTt()` and the backwards-compatible `getBodyStateAtTt()` return physical body centers for every gravity source. For systems whose low-order heliocentric elements describe a barycenter (Earth-Moon, Jupiter and its modelled moons, Saturn-Titan, and Neptune-Triton), the primary is displaced by the modelled satellites' mass-weighted states. `getEphemerisTargetStateAtTt()` retains the pipeline target convention above. This prevents a system barycenter from being combined with the primary body's GM while its satellites are also applied independently.

## Dynamics reference frames

`SolarSystemSimulator` defaults to:

```ts
{ kind: "body-centered", originBodyId: "sun" }
```

Body states and spacecraft states must be expressed relative to that origin. Point-mass gravity includes the origin body's translational indirect acceleration, so the Sun-centered frame is not incorrectly treated as inertial.

Use `{ kind: "inertial" }` only when the custom provider and spacecraft state are expressed in one genuinely inertial frame. The body-centered correction handles translation, not rotating-frame Coriolis, centrifugal, or Euler terms.

When J2 is enabled, each affected body needs a pole direction expressed in the provider's coordinate axes. The built-in analytical provider uses fixed ecliptic-J2000 pole directions. A custom provider must supply matching `j2PoleDirections`.

## Maneuver event semantics

A `SimulationState` at a timestamp is a post-event state: impulses scheduled at that exact timestamp are already included.

- forward propagation applies impulses in `(currentTime, targetTime]`
- backward propagation reverses impulses in `(targetTime, currentTime]`

This half-open convention prevents a maneuver at a chained propagation or trajectory-sample boundary from being applied twice. Reversing an impulse restores both its velocity change and its Tsiolkovsky mass change when an Isp is supplied.

`simulateTrajectory` returns the union of the regular sampling grid and each unique impulse timestamp inside the propagation interval. Impulse-time samples are post-event states, and regular plus impulse samples share the 100,001-point total safety limit.

The core simulator owns event timestamps exactly. The Mission Workbench additionally treats UI nodes within `1e-6 s` of the mission Epoch as Epoch nodes, folds them once into the post-event initial state, and omits them from subsequent Worker commands. Nodes outside that UI tolerance remain ordinary future impulses.

Propulsion command modes have distinct meanings:

- `impulse`: instantaneous delta-v in m/s; Isp is optional
- `acceleration`: prescribed acceleration in m/s²; mass is unchanged without Isp
- `thrust`: force in N; positive finite Isp is required and mass flow is modelled

The current mass model has no separate dry-mass field. Propagation fails explicitly if a finite burn exhausts total modelled mass instead of clamping the state.

## Transfer planners

Hohmann planning is valid only for finite, non-zero, approximately circular, coplanar, same-direction two-body states. The result includes the required phase, current phase, signed phase error, tolerance, and `isPhaseAligned`. A non-aligned result is useful for opportunity assessment but must not be executed as though it were an intercept plan. The circularization burn direction is based on the transfer orbit's theoretical antipodal arrival tangent.

The Lambert solver validates all inputs and solver options. It returns only after its time-of-flight residual meets the requested tolerance; failure to bracket or converge throws an error rather than returning the nearest sampled pseudo-solution.

A Lambert solution is still an ideal two-body boundary-value solution. The browser therefore propagates its impulse plan through the N-body simulator and reports the resulting arrival miss distance as a separate validation signal.
