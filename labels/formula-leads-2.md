# The formula leads for the owners (CA15)

The list has 32 of the 32 classes with a home and with no verdict. 502 other classes have no home, so they are not in the list.
The gate of the home reads 20 verdicts on real copies of the version `formulas/2`.

- The home comes from the table of known formulas (`formula-homes.ts`). It can be wrong.
- The owner of the home reads each lead and gives a verdict: `right`, `partial-home`, `partial-members` or `wrong`.
- `right`: the members are copies of one formula, and the formula has its place in the home.
- `partial-home`: the members are copies, but they belong in a different home.
- `partial-members`: only some members are copies.
- `wrong`: the members only share a shape.
- Each verdict goes into `formulas-1.jsonl` with the hash, the verdict, the reason, the day and `"version": "formulas/2"`.

## exact-math: `@mark1russell7/predicates`, `@mark1russell7/rational`, `@mark1russell7/expression`, `@mark1russell7/linear`, `@mark1russell7/integer`

### `4dc4403ed0c8f3fb`

- Skeleton: `call( G:Math.sign (- (* (- V V ) (- V V ) ) (* (- V V ) (- V V ) ) ) )`
- The reason of the home: The sign of the orientation of three points.
- 2 members in 2 repositories: geo, rigor
- Function names: `fanOf.part.rings.forEach()`, `turn`

| Repository | Place | Function |
| --- | --- | --- |
| geo | `packages/geo/src/area.ts:149` | `fanOf.part.rings.forEach()` |
| rigor | `packages/statistics/src/calibration/u-statistic-interval.ts:18` | `turn` |

### `3371b57ca8982285`

- Skeleton: `(% (+ (% V V ) V ) V )`
- The reason of the home: The remainder with the sign of the divisor, as in modular arithmetic.
- 6 members in 4 repositories: algebra, canon, client, systems
- Function names: `inverseModulo`, `integerIdeal.reduce`, `residueOf`, `canonicalScope.scope.residues.map()`, `tilesFor`, `instantText`

| Repository | Place | Function |
| --- | --- | --- |
| algebra | `packages/structures/src/integers-mod.ts:39` | `inverseModulo` |
| algebra | `packages/structures/src/quotient.ts:219` | `integerIdeal.reduce` |
| canon | `packages/ontology/src/scope.ts:79` | `residueOf` |
| canon | `packages/ontology/src/scope.ts:96` | `canonicalScope.scope.residues.map()` |
| client | `packages/geo/src/mercator.ts:79` | `tilesFor` |
| systems | `packages/algebra/src/clock.ts:995` | `instantText` |

## files: `@mark1russell7/files`

### `cb29a9d65f4966f5`

- Skeleton: `(| (| (<< (- V N:1980 ) N:9 ) (<< (+ call( V ) N:1 ) N:5 ) ) call( V ) )`
- The reason of the home: A date of a ZIP entry, in the DOS format.
- 3 members in 3 repositories: client, crawler, files
- Function names: `toDosTime`, `dosTime`, `dosFields`

| Repository | Place | Function |
| --- | --- | --- |
| client | `packages/archive/src/zip.ts:91` | `toDosTime` |
| crawler | `packages/polite-crawler/src/zip.ts:171` | `dosTime` |
| files | `packages/files/src/archive.ts:522` | `dosFields` |

### `ac2e1c9d6ad8c290`

- Skeleton: `(+ N:512 (* call( G:Math.ceil (/ V N:512 ) ) N:512 ) )`
- The reason of the home: The size of a tar entry, in blocks of 512 bytes.
- 5 members in 4 repositories: client, ireko, release-train, systems
- Function names: `readFromTarball`, `readTarball`, `tarFiles`, `tarEntry`, `entries`

| Repository | Place | Function |
| --- | --- | --- |
| client | `scripts/lib/workspace.ts:113` | `readFromTarball` |
| ireko | `packages/ireko/scripts/smoke.mjs:69` | `readTarball` |
| release-train | `packages/release-train/src/release.ts:37` | `tarFiles` |
| systems | `packages/kind/src/tools.ts:146` | `tarEntry` |
| systems | `scripts/smoke.mjs:124` | `entries` |

### `acce530046249af3`

- Skeleton: `(* call( G:Math.ceil (/ V N:512 ) ) N:512 )`
- The reason of the home: The size of a tar entry, in blocks of 512 bytes.
- 6 members in 5 repositories: client, crawler, ireko, release-train, systems
- Function names: `readFromTarball`, `readTarball`, `tarFiles`, `tarEntry`, `entries`

| Repository | Place | Function |
| --- | --- | --- |
| client | `scripts/lib/workspace.ts:113` | `readFromTarball` |
| crawler | `scripts/smoke.ts:160` | `readTarball` |
| ireko | `packages/ireko/scripts/smoke.mjs:69` | `readTarball` |
| release-train | `packages/release-train/src/release.ts:37` | `tarFiles` |
| systems | `packages/kind/src/tools.ts:146` | `tarEntry` |
| systems | `scripts/smoke.mjs:124` | `entries` |

## geography: `@mark1russell7/geo`

### `575d06c167a03765`

- Skeleton: `(+ (** call( G:Math.sin (/ V N:2 ) ) N:2 ) (* (* call( G:Math.cos call( V V ) ) call( G:Math.cos call( V V ) ) ) (** call( G:Math.sin (/ V N:2 ) ) N:2 ) ) )`
- The reason of the home: The haversine of the distance on a sphere.
- 2 members in 2 repositories: client, geo
- Function names: `greatCircleKm`, `centralAngleRadians`

| Repository | Place | Function |
| --- | --- | --- |
| client | `packages/geo/src/distance.ts:25` | `greatCircleKm` |
| geo | `packages/geo/src/sphere.ts:44` | `centralAngleRadians` |

## geometry: `@mark1russell7/layout-contract`

### `9a6b9f3d716b7c82`

- Skeleton: `(- call( G:Math.min (+ V V ) (+ V V ) ) call( G:Math.max V V ) )`
- The reason of the home: The overlap of two boxes on one axis.
- 16 members in 5 repositories: lag, layout-contract, otel-ts, packing, visuals
- Function names: `drawSpanBars`, `overlapArea`, `overlapOf`, `overlapOf3`, `sampleFlameSpans.<expr>.map().starts.reduce()`, `readsBefore`

| Repository | Place | Function |
| --- | --- | --- |
| lag | `packages/site/src/playground/timeline/draw.ts:345` | `drawSpanBars` |
| layout-contract | `packages/layout-contract/src/balance.ts:57` | `overlapArea` |
| layout-contract | `packages/layout-contract/src/balance.ts:58` | `overlapArea` |
| layout-contract | `packages/layout-contract/src/geometry.ts:216` | `overlapOf` |
| layout-contract | `packages/layout-contract/src/geometry.ts:217` | `overlapOf` |
| layout-contract | `packages/layout-contract/src/geometry3.ts:256` | `overlapOf3` |
| layout-contract | `packages/layout-contract/src/geometry3.ts:257` | `overlapOf3` |
| layout-contract | `packages/layout-contract/src/geometry3.ts:258` | `overlapOf3` |
| | 8 more in `formulas.json` | |

### `13ad685c8bf1635d`

- Skeleton: `call( G:Math.hypot (- (+ V (/ V N:2 ) ) V ) (- (+ V (/ V N:2 ) ) V ) )`
- The reason of the home: The distance of two points, or the length of a vector.
- 5 members in 3 repositories: ireko, packing, visuals
- Function names: `obstaclesOf.<anonymous>`, `distanceCorrelation.cells.map()[2]`, `distanceDisplacement.cells.map()`, `platesAround.distance`, `leaderPlaces.sides.forEach()`

| Repository | Place | Function |
| --- | --- | --- |
| ireko | `packages/ireko/src/core/engine/route.ts:111` | `obstaclesOf.<anonymous>` |
| packing | `packages/packing/bench/treemap-spatial.ts:84` | `distanceCorrelation.cells.map()[2]` |
| packing | `packages/packing/bench/treemap-spatial.ts:105` | `distanceDisplacement.cells.map()` |
| visuals | `packages/visuals/src/graph/paint.ts:425` | `platesAround.distance` |
| visuals | `packages/visuals/src/labels/leader.ts:103` | `leaderPlaces.sides.forEach()` |

### `502dce6cb9ad448e`

- Skeleton: `call( G:Math.max N:0 call( G:Math.min N:1 (/ (+ (* (- V V ) V ) (* (- V V ) V ) ) V ) ) )`
- The reason of the home: The place of the nearest point on a segment, from 0 to 1.
- 4 members in 2 repositories: geo, layout-contract
- Function names: `lineReference.nearest`, `pointSegmentDistance`, `nearestOnSegment`, `onRing`

| Repository | Place | Function |
| --- | --- | --- |
| geo | `packages/geo/src/line.ts:202` | `lineReference.nearest` |
| layout-contract | `packages/layout-contract/src/geometry.ts:364` | `pointSegmentDistance` |
| layout-contract | `packages/layout-contract/src/geometry.ts:377` | `nearestOnSegment` |
| layout-contract | `packages/layout-contract/src/rules.ts:570` | `onRing` |

### `afcb502fe6c69743`

- Skeleton: `call( G:Math.hypot (- (+ V V ) V ) (- (+ V V ) V ) )`
- The reason of the home: The distance of two points, or the length of a vector.
- 2 members in 2 repositories: ireko, packing
- Function names: `rhoOf`, `discDepth`

| Repository | Place | Function |
| --- | --- | --- |
| ireko | `packages/site/src/lib/spiral.ts:20` | `rhoOf` |
| packing | `packages/packing/src/collision.ts:136` | `discDepth` |

### `de83b24e541e044a`

- Skeleton: `(|| call( G:Math.hypot (- V V ) (- V V ) ) N:1 )`
- The reason of the home: The distance of two points, or the length of a vector.
- 3 members in 3 repositories: algebra, coeval, otel-ts
- Function names: `Explorer.renderScene`, `arrowShape`, `NodeGraphPanel.graph.edges.map()`

| Repository | Place | Function |
| --- | --- | --- |
| algebra | `packages/site/src/explorer.ts:548` | `Explorer.renderScene` |
| coeval | `packages/site/src/components/TreeSvg.tsx:78` | `arrowShape` |
| otel-ts | `packages/otel-sink-ui/src/panels.tsx:764` | `NodeGraphPanel.graph.edges.map()` |

### `8a89c36917ac57b4`

- Skeleton: `call( G:Math.hypot (- V V ) (- V V ) (- V V ) )`
- The reason of the home: The distance of two points, or the length of a vector.
- 5 members in 2 repositories: layout-contract, visuals
- Function names: `distance3`, `changeOf`, `reachOf`, `addSegments`, `createStage.setDepth`

| Repository | Place | Function |
| --- | --- | --- |
| layout-contract | `packages/layout-contract/src/geometry3.ts:88` | `distance3` |
| visuals | `packages/visuals/src/compare.ts:64` | `changeOf` |
| visuals | `packages/visuals/src/extent.ts:120` | `reachOf` |
| visuals | `packages/visuals/src/globe/content.ts:190` | `addSegments` |
| visuals | `packages/visuals/src/stage/stage.ts:318` | `createStage.setDepth` |

### `6b75c40d85b9c880`

- Skeleton: `(* call( G:Math.hypot (- V V ) (- V V ) ) V )`
- The reason of the home: The distance of two points, or the length of a vector.
- 2 members in 2 repositories: algebra, mark1russell7.github.io
- Function names: `Explorer.renderScene`, `Board.useLoop()`

| Repository | Place | Function |
| --- | --- | --- |
| algebra | `packages/site/src/explorer.ts:539` | `Explorer.renderScene` |
| mark1russell7.github.io | `packages/site/src/board/Board.tsx:131` | `Board.useLoop()` |

### `d1d2f6b5abca0b6f`

- Skeleton: `(+ V call( G:Math.hypot (- V V ) (- V V ) ) )`
- The reason of the home: The distance of two points, or the length of a vector.
- 2 members in 2 repositories: geo, layout-contract
- Function names: `lineReference`, `locateOnPolyline`

| Repository | Place | Function |
| --- | --- | --- |
| geo | `packages/geo/src/line.ts:185` | `lineReference` |
| layout-contract | `packages/layout-contract/src/geometry.ts:428` | `locateOnPolyline` |

### `254b28b219ae9bb9`

- Skeleton: `(- call( G:Math.hypot (- V V ) (- V V ) ) V )`
- The reason of the home: The distance of two points, or the length of a vector.
- 2 members in 2 repositories: layout-contract, packing
- Function names: `pointRegionDistance`, `leastClearance`

| Repository | Place | Function |
| --- | --- | --- |
| layout-contract | `packages/layout-contract/src/geometry.ts:611` | `pointRegionDistance` |
| packing | `packages/packing/bench/circles.ts:125` | `leastClearance` |

### `f08f5ef2ca313705`

- Skeleton: `(* call( G:Math.hypot V V ) call( G:Math.hypot V V ) )`
- The reason of the home: The distance of two points, or the length of a vector.
- 2 members in 2 repositories: layout-contract, packing
- Function names: `rulesOf`, `angularDisplacement`

| Repository | Place | Function |
| --- | --- | --- |
| layout-contract | `packages/joint/src/compact.ts:427` | `rulesOf` |
| packing | `packages/packing/bench/treemap-spatial.ts:124` | `angularDisplacement` |

### `9c3bd61554b123f6`

- Skeleton: `(+ (/ call( G:Math.hypot V V ) N:2 ) V )`
- The reason of the home: The distance of two points, or the length of a vector.
- 2 members in 2 repositories: ireko, vex
- Function names: `arrange`, `radialArrange`

| Repository | Place | Function |
| --- | --- | --- |
| ireko | `packages/site/src/lib/spiral.ts:37` | `arrange` |
| vex | `packages/pilots/src/ireko-radial.ts:109` | `radialArrange` |

## plain-text: `@mark1russell7/text`

### `d10b509665f691e5`

- Skeleton: `(/ call( G:Math.round (* V N:10000 ) ) N:10000 )`
- The reason of the home: A number with a fixed count of decimals.
- 26 members in 10 repositories: alerts, client, codeatlas, crawler, layout-contract, netdiag, packing, rigor, template, visuals
- Function names: `rounded`, `round`, `round4`, `r4`, `fourth`, `rowsOfSamples.samples.map()`

| Repository | Place | Function |
| --- | --- | --- |
| alerts | `packages/source-wikimedia/src/fetch.ts:80` | `rounded` |
| client | `packages/geo/src/procedures/geo/weatherAlerts.ts:14` | `rounded` |
| codeatlas | `packages/atlas/src/atlas.ts:288` | `round` |
| crawler | `packages/polite-crawler/eval/decisions/laya.mts:415` | `round4` |
| crawler | `packages/polite-crawler/eval/decisions/score.mts:50` | `round` |
| layout-contract | `packages/joint/src/time-arms.ts:204` | `r4` |
| netdiag | `packages/lab/src/sim/policy.ts:84` | `fourth` |
| netdiag | `packages/lab/src/sim/report.ts:539` | `fourth` |
| | 18 more in `formulas.json` | |

### `c1c6065fcafb1635`

- Skeleton: `(/ call( G:Math.round (* V N:1000000 ) ) N:1000000 )`
- The reason of the home: A number with a fixed count of decimals.
- 40 members in 7 repositories: alerts, crawler, geo, lag, packing, runner-dispatch, systems
- Function names: `round6`, `micro`, `round`, `ticksOf`, `band`, `time`

| Repository | Place | Function |
| --- | --- | --- |
| alerts | `packages/testkit/src/seed-files.ts:301` | `round6` |
| crawler | `packages/site/scripts/eval-b-data.ts:139` | `micro` |
| geo | `packages/bench/src/buffers.ts:69` | `round6` |
| geo | `packages/bench/src/map.ts:82` | `round6` |
| geo | `packages/bench/src/shapes.ts:58` | `round6` |
| lag | `packages/site/src/playground/timeline/epochs.ts:226` | `round` |
| packing | `packages/packing/bench/adversary.ts:516` | `round6` |
| runner-dispatch | `packages/site/src/measures-demo.ts:204` | `ticksOf` |
| | 32 more in `formulas.json` | |

### `15406d9c763ff46b`

- Skeleton: `call( V (/ call( G:Math.round (* V N:1000 ) ) N:1000 ) )`
- The reason of the home: A number with a fixed count of decimals, as a text.
- 10 members in 7 repositories: alerts, client, codeatlas, crawler, packing, rigor, systems
- Function names: `degrees`, `referenceText.references.map()`, `show`, `round`, `serializeBare`, `anchorMarkdown.n`

| Repository | Place | Function |
| --- | --- | --- |
| alerts | `packages/source-faa/scripts/airport-states.ts:29` | `degrees` |
| alerts | `packages/source-manifold/src/market.ts:80` | `referenceText.references.map()` |
| client | `packages/room-view/src/file.ts:73` | `show` |
| codeatlas | `packages/precision/src/check.ts:260` | `round` |
| crawler | `packages/polite-crawler/src/webbotauth.ts:335` | `serializeBare` |
| packing | `packages/packing/bench/anchor.ts:81` | `anchorMarkdown.n` |
| packing | `packages/packing/bench/change.ts:112` | `changeMarkdown.n` |
| packing | `packages/packing/bench/change.ts:168` | `stepMarkdown.n` |
| | 2 more in `formulas.json` | |

### `fbfe4a7d63c03050`

- Skeleton: `(/ call( G:Math.round (* (/ V V ) N:10 ) ) N:10 )`
- The reason of the home: A ratio with a fixed count of decimals.
- 8 members in 5 repositories: alerts, headroom, release-train, system-stack, visuals
- Function names: `hoursText`, `leaseUse`, `rankStarters.rate`, `selfMemoryParts.parts.map()`, `selfMemory`, `days`

| Repository | Place | Function |
| --- | --- | --- |
| alerts | `packages/source-gfz/scripts/measure-link.ts:146` | `hoursText` |
| headroom | `packages/core/src/lease-use.ts:78` | `leaseUse` |
| headroom | `packages/core/src/start-log.ts:1290` | `rankStarters.rate` |
| headroom | `packages/daemon/src/self-memory.ts:88` | `selfMemoryParts.parts.map()` |
| headroom | `packages/daemon/src/self-memory.ts:101` | `selfMemory` |
| release-train | `packages/release-train/src/pin-lag.ts:76` | `days` |
| system-stack | `packages/stack-hazards/src/exposure.ts:279` | `nuclearExposure.<expr>.map()` |
| visuals | `packages/site/src/thread/mount.ts:383` | `mountThreadView.shapeNow` |

### `81dc9a7a001d777c`

- Skeleton: `call( V (/ call( G:Math.round (* V N:10 ) ) N:10 ) )`
- The reason of the home: A number with a fixed count of decimals, as a text.
- 13 members in 6 repositories: alerts, codeatlas, headroom, layout-contract, splay, visuals
- Function names: `ms`, `round`, `start.loadDimensions.value`, `rateText`, `n`, `num`

| Repository | Place | Function |
| --- | --- | --- |
| alerts | `packages/testkit/src/view-steps.ts:134` | `ms` |
| codeatlas | `packages/atlas/src/dimensions.ts:491` | `round` |
| codeatlas | `packages/site/src/page.ts:524` | `start.loadDimensions.value` |
| headroom | `packages/core/src/own-starts.ts:154` | `rateText` |
| layout-contract | `packages/site/src/draw.ts:6` | `n` |
| layout-contract | `packages/site/src/efficacy.ts:51` | `n` |
| layout-contract | `packages/site/src/sweep.ts:120` | `n` |
| splay | `site/src/layout.ts:31` | `num` |
| | 5 more in `formulas.json` | |

### `a3bef71f17d4de6c`

- Skeleton: `(/ call( G:Math.round (* (/ V V ) N:100 ) ) N:100 )`
- The reason of the home: A ratio with a fixed count of decimals.
- 5 members in 3 repositories: crawler, headroom, systems
- Function names: `ratioOf`, `Engine.releasePeakCores`, `serve`, `poll`

| Repository | Place | Function |
| --- | --- | --- |
| crawler | `packages/polite-crawler/eval/measure.mts:222` | `ratioOf` |
| headroom | `packages/core/src/engine.ts:3775` | `Engine.releasePeakCores` |
| systems | `packages/kind/image/agent.mjs:272` | `serve` |
| systems | `packages/kind/image/agent.mjs:273` | `serve` |
| systems | `packages/kind/image/agent.mjs:369` | `poll` |

### `39637cbcc41e4dc9`

- Skeleton: `(/ call( G:Math.round (* (/ V V ) N:1000000 ) ) N:1000000 )`
- The reason of the home: A ratio with a fixed count of decimals.
- 7 members in 2 repositories: packing, systems
- Function names: `share`, `backlogOf.of`, `checkedOf.of`, `dependencyOf.of`, `flappingOf.of`, `lostZoneOf.of`

| Repository | Place | Function |
| --- | --- | --- |
| packing | `packages/packing/bench/corpus-cover.ts:123` | `share` |
| systems | `packages/cells/src/backlog.ts:88` | `backlogOf.of` |
| systems | `packages/cells/src/callers.ts:376` | `checkedOf.of` |
| systems | `packages/cells/src/callers.ts:719` | `dependencyOf.of` |
| systems | `packages/cells/src/callers.ts:805` | `flappingOf.of` |
| systems | `packages/cells/src/callers.ts:887` | `lostZoneOf.of` |
| systems | `packages/cells/src/callers.ts:990` | `slowOf.of` |

### `749e80a90b7ae661`

- Skeleton: `call( V (/ call( G:Math.round (* V N:1000000 ) ) N:1000000 ) )`
- The reason of the home: A number with a fixed count of decimals, as a text.
- 17 members in 2 repositories: runner-dispatch, systems
- Function names: `ticksOf`, `band`, `time`, `us`

| Repository | Place | Function |
| --- | --- | --- |
| runner-dispatch | `packages/site/src/measures-demo.ts:204` | `ticksOf` |
| systems | `packages/cells/src/accept-queue.ts:50` | `band` |
| systems | `packages/cells/src/accept-queue.ts:51` | `band` |
| systems | `packages/cells/src/backlog.ts:59` | `time` |
| systems | `packages/cells/src/callers.ts:220` | `time` |
| systems | `packages/cells/src/conntrack.ts:67` | `band` |
| systems | `packages/cells/src/conntrack.ts:68` | `band` |
| systems | `packages/cells/src/dns.ts:75` | `time` |
| | 9 more in `formulas.json` | |

### `8c2824046f509321`

- Skeleton: `call( V (/ call( G:Math.round (* V N:100 ) ) N:100 ) )`
- The reason of the home: A number with a fixed count of decimals, as a text.
- 3 members in 2 repositories: alerts, lag-hud
- Function names: `number`, `round`, `formatLagValue`

| Repository | Place | Function |
| --- | --- | --- |
| alerts | `packages/site/src/interests-view.ts:69` | `number` |
| alerts | `packages/source-cloudflare-radar/src/series.ts:149` | `round` |
| lag-hud | `packages/hud/src/meter.ts:157` | `formatLagValue` |

## random: `@mark1russell7/rigor-generators`

### `eb2f9b35f651a632`

- Skeleton: `(>>> (+ call( G:Math.imul V N:1664525 ) N:1013904223 ) N:0 )`
- The reason of the home: A step of a hash or of a seeded generator, as in mulberry32.
- 2 members in 2 repositories: client, otel-ts
- Function names: `seeded.<anonymous>`

| Repository | Place | Function |
| --- | --- | --- |
| client | `packages/client-collections/src/testing/storage-contract.ts:308` | `seeded.<anonymous>` |
| otel-ts | `bench/profiles-size.ts:70` | `seeded.<anonymous>` |

### `33a3a12df4e72e31`

- Skeleton: `(>>> call( G:Math.imul (^ V call( V N:0 ) ) N:16777619 ) N:0 )`
- The reason of the home: A step of a hash or of a seeded generator, as in mulberry32.
- 2 members in 2 repositories: coeval, ireko
- Function names: `orderSeed`, `hashOf`

| Repository | Place | Function |
| --- | --- | --- |
| coeval | `packages/core/src/conform.ts:1035` | `orderSeed` |
| ireko | `packages/site/scripts/og-image.mjs:185` | `hashOf` |

## statistics: `@mark1russell7/rigor-statistics`

### `09d0962637c9f9fd`

- Skeleton: `call( G:Math.min (- V N:1 ) call( G:Math.floor (* V V ) ) )`
- The reason of the home: The index of a quantile in a sorted list.
- 5 members in 5 repositories: client, crawler, grafana-infra, rigor, template
- Function names: `percentile`, `quantile`, `at`, `groupsOf`, `heatStep`

| Repository | Place | Function |
| --- | --- | --- |
| client | `packages/site/src/pages/Lab.tsx:223` | `percentile` |
| crawler | `packages/polite-crawler/bench/find.mts:608` | `quantile` |
| grafana-infra | `bench/sink/load.ts:195` | `at` |
| rigor | `packages/statistics/src/compare.ts:268` | `groupsOf` |
| template | `packages/site-pages/src/explorer/model.ts:717` | `heatStep` |

### `c0bb58489062d5da`

- Skeleton: `(* (/ V V ) call( G:Math.sqrt (+ (/ (* V (- N:1 V ) ) V ) (/ V (* (* N:4 V ) V ) ) ) ) )`
- The reason of the home: The half width of a Wilson interval.
- 2 members in 2 repositories: packing, rigor
- Function names: `wilson`

| Repository | Place | Function |
| --- | --- | --- |
| packing | `packages/packing/bench/coverage.ts:435` | `wilson` |
| rigor | `packages/statistics/src/tests.ts:129` | `wilson` |

### `1a97e6dc8c7515fa`

- Skeleton: `(+ V (** (- V V ) N:2 ) )`
- The reason of the home: A step of the sum of squared deviations, as in a standard deviation.
- 18 members in 6 repositories: client, lag, layout-contract, netdiag, packing, rigor
- Function names: `spreadOf.values.reduce()`, `sampleSD.values.reduce()`, `binStat.values.reduce()[2]`, `bestOfMany.differences.map()[3]`, `r2Of.real.reduce()[2]`, `saltelliIndices.ys.reduce()[2]`

| Repository | Place | Function |
| --- | --- | --- |
| client | `packages/client-mongo/bench/gate-spread.ts:104` | `spreadOf.values.reduce()` |
| client | `scripts/lib/paired-time.ts:170` | `sampleSD.values.reduce()` |
| lag | `packages/site/src/playground/timeline/epochs.ts:131` | `binStat.values.reduce()[2]` |
| layout-contract | `packages/joint/src/best-of-many.ts:82` | `bestOfMany.differences.map()[3]` |
| layout-contract | `packages/joint/src/fit-cost.ts:162` | `r2Of.real.reduce()[2]` |
| layout-contract | `packages/joint/src/sensitivity.ts:243` | `saltelliIndices.ys.reduce()[2]` |
| layout-contract | `packages/joint/src/surrogate.ts:430` | `fitSurrogate.ys.reduce()` |
| layout-contract | `packages/joint/src/surrogate.ts:444` | `fitSurrogate.penaltyGrid.map().lambdas.map().rows.reduce()` |
| | 10 more in `formulas.json` | |

### `b58d59570130afd7`

- Skeleton: `(? (=== V N:0 ) V (? (=== (% V N:2 ) N:1 ) V (/ (+ V V ) N:2 ) ) )`
- The reason of the home: The median of a sorted list.
- 2 members in 2 repositories: client, systems
- Function names: `median`, `judgeReconnects`

| Repository | Place | Function |
| --- | --- | --- |
| client | `scripts/setup-profile.ts:164` | `median` |
| systems | `packages/kind/src/reconnects.ts:230` | `judgeReconnects` |
