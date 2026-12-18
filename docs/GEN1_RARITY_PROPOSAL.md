# Generation I Rarity Proposal

**Status: approved after user review.**

## Basis

This is a manual gameplay classification based on encounter and acquisition
availability across Pokémon Red, Blue, and Yellow, plus user-approved
progression and perceived specialness. It does not derive rarity from stats. The five Legendary-tier assignments are Articuno, Zapdos, Moltres,
Mewtwo, and Mew (mythical, but included in the concept's Legendary tier).

The editable source is [`src/data/gen1-rarity-map.json`](../src/data/gen1-rarity-map.json).
It explicitly assigns all 151 National Dex IDs exactly once.

## Approved groups

- **Common — 56:** #010 caterpie, #011 metapod, #012 butterfree, #013 weedle,
  #014 kakuna, #015 beedrill, #016 pidgey, #017 pidgeotto, #018 pidgeot,
  #019 rattata, #020 raticate, #021 spearow, #022 fearow, #029 nidoran-f,
  #030 nidorina, #032 nidoran-m, #033 nidorino, #041 zubat, #042 golbat, #043 oddish, #044 gloom, #045 vileplume, #046 paras,
  #047 parasect, #048 venonat, #049 venomoth, #050 diglett, #051 dugtrio,
  #052 meowth, #053 persian, #060 poliwag, #061 poliwhirl, #062 poliwrath,
  #066 machop, #067 machoke, #069 bellsprout, #070 weepinbell, #071 victreebel,
  #072 tentacool, #073 tentacruel, #074 geodude, #075 graveler, #084 doduo, #085 dodrio, #098 krabby, #099 kingler, #100 voltorb,
  #101 electrode, #102 exeggcute, #103 exeggutor, #104 cubone, #105 marowak,
  #116 horsea, #117 seadra, #118 goldeen, #129 magikarp.
- **Uncommon — 51:** #023 ekans, #024 arbok, #026 raichu, #027 sandshrew,
  #028 sandslash, #031 nidoqueen, #034 nidoking, #035 clefairy, #036 clefable, #037 vulpix, #038 ninetales,
  #039 jigglypuff, #040 wigglytuff, #054 psyduck, #055 golduck, #056 mankey,
  #057 primeape, #058 growlithe, #059 arcanine, #063 abra, #064 kadabra,
  #065 alakazam, #068 machamp, #076 golem, #077 ponyta, #078 rapidash, #079 slowpoke, #080 slowbro,
  #081 magnemite, #082 magneton, #086 seel, #087 dewgong, #088 grimer, #089 muk,
  #090 shellder, #091 cloyster, #092 gastly, #093 haunter, #094 gengar, #095 onix,
  #096 drowzee, #097 hypno, #109 koffing, #110 weezing, #111 rhyhorn,
  #112 rhydon, #114 tangela, #119 seaking, #120 staryu, #121 starmie,
  #132 ditto.
- **Rare — 39:** #001 bulbasaur, #002 ivysaur, #003 venusaur, #004 charmander,
  #005 charmeleon, #006 charizard, #007 squirtle, #008 wartortle, #009 blastoise,
  #025 pikachu, #083 farfetchd, #106 hitmonlee, #107 hitmonchan, #108 lickitung,
  #113 chansey, #115 kangaskhan, #122 mr-mime, #123 scyther, #124 jynx,
  #125 electabuzz, #126 magmar, #127 pinsir, #128 tauros, #130 gyarados, #131 lapras,
  #133 eevee, #134 vaporeon, #135 jolteon, #136 flareon, #137 porygon,
  #138 omanyte, #139 omastar, #140 kabuto, #141 kabutops, #142 aerodactyl,
  #143 snorlax, #147 dratini, #148 dragonair, #149 dragonite.
- **Legendary — 5:** #144 articuno, #145 zapdos, #146 moltres, #150 mewtwo,
  #151 mew.

## Probability consequence

The approved weights (60% / 30% / 9% / 1%) apply to tiers. With the approved
56 / 51 / 39 / 5 group sizes, a uniform pick within each tier yields about
1.07% per Common species, 0.59% per Uncommon species, 0.23% per Rare species,
and 0.20% per Legendary species.

## Approved classification changes

These approved manual changes account for perceived progression and
specialness, in addition to original-game availability:

| Species | Previous tier | Approved tier | Rationale |
|---|---|---|---|
| #031 nidoqueen | Common | Uncommon | Fully evolved, less common progression endpoint |
| #034 nidoking | Common | Uncommon | Fully evolved, less common progression endpoint |
| #068 machamp | Common | Uncommon | Trade evolution and fully evolved |
| #076 golem | Common | Uncommon | Trade evolution and fully evolved |
| #130 gyarados | Uncommon | Rare | Iconic, high-effort Magikarp evolution |

The approved group sizes are 56 Common / 51 Uncommon / 39 Rare / 5 Legendary.
These five manual changes reflect user-approved progression and perceived
specialness, not objective availability data; they are in
`gen1-rarity-map.json`.

The other Common final-stage species were also reviewed and remain Common for
now: Butterfree, Beedrill, Pidgeot, Raticate, Fearow, Vileplume, Parasect,
Dugtrio, Persian, Poliwrath, Victreebel, Tentacruel, Dodrio, Kingler, Electrode,
Exeggutor, and Marowak. They mostly evolve from Common species through ordinary
level or stone progression; the four approved Uncommon moves above are the
specific exceptions.

## Maintenance gate

The current map is approved. Review any future subjective assignment changes
before editing the tier arrays; the importer rejects missing IDs, duplicates,
unknown tiers, and IDs outside 1–151. Re-run `npm run pokemon:sync` after an
approved edit so the catalog records the current map.

**Verify:** `npm test` checks that all 151 catalog rarities match this explicit
map and that the configured tier weights still resolve at their exact
boundaries.
