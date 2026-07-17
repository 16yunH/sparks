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
- planetary targets: planetary-system barycenters

Sampled SPICE positions and velocities are stored as kilometres and kilometres per second, then converted to SI units at the provider boundary. Exact endpoint samples are supported. Requests before the first sample or after the last sample return no result; the provider does not clamp or extrapolate.

The asynchronous ephemeris pipeline evaluates sources in priority order for each body and resolves requested bodies concurrently. A propagation step itself is synchronous, so a `SpiceTableProvider` can be adapted with `createBodyStateProvider()` after its data is loaded and validated.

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

Propulsion command modes have distinct meanings:

- `impulse`: instantaneous delta-v in m/s; Isp is optional
- `acceleration`: prescribed acceleration in m/s²; mass is unchanged without Isp
- `thrust`: force in N; positive finite Isp is required and mass flow is modelled

The current mass model has no separate dry-mass field. Propagation fails explicitly if a finite burn exhausts total modelled mass instead of clamping the state.

## Transfer planners

Hohmann planning is valid only for finite, non-zero, approximately circular, coplanar, same-direction two-body states. The result includes the required phase, current phase, signed phase error, tolerance, and `isPhaseAligned`. A non-aligned result is useful for opportunity assessment but must not be executed as though it were an intercept plan. The circularization burn direction is based on the transfer orbit's theoretical antipodal arrival tangent.

The Lambert solver validates all inputs and solver options. It returns only after its time-of-flight residual meets the requested tolerance; failure to bracket or converge throws an error rather than returning the nearest sampled pseudo-solution.

A Lambert solution is still an ideal two-body boundary-value solution. The browser therefore propagates its impulse plan through the N-body simulator and reports the resulting arrival miss distance as a separate validation signal.
