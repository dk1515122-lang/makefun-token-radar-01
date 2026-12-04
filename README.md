# Token Radar — pre-token launch radar

[![Token Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)

![Entry rank](https://make.fun/badge/token-radar-01/dk1515122-lang/makefun-token-radar-01/rank.svg)

![Entry reward](https://make.fun/badge/token-radar-01/dk1515122-lang/makefun-token-radar-01/reward.svg)

My entry for the [Token Radar](https://make.fun/bounty/token-radar-01) bounty on [make.fun](https://make.fun).

The program (`main.ts`, Node, standard library only) reads the sealed DefiLlama snapshot at `/input/snapshot.json` and ranks 198 strictly rankable pre-token protocols by implied value — every one of the snapshot's 40 watchlist protocols included. Protocols that are wrapped, staked or bridged products of a token that already trades are set aside in their own view, each with the reason named.

The value model is calibrated from the snapshot itself: for each category it takes the median market-cap/TVL multiple of the 144 protocols in the snapshot whose token already trades, shrunk toward the global median, and combines it with a token-likelihood prior, a tightened seven-day momentum term, a maturity term, a chain-breadth term and visible risk discounts. Every row's detail view shows the full factor decomposition, the peer range behind the multiple, and a six-step farm plan with concrete costs and durations.

Running it writes `/output/board.json`, copies the dashboard (`dashboard/` — no network, sortable and filterable, with a detail view per protocol) and the screenshots to `/output`, and writes `/output/dossier.json`.
