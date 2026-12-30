# Nutrition sources

Where each number in `packages/shared/src/nutrition/` comes from. A model cites
one entry by id and uses only the numbers listed under it. What the app changes
afterwards (the point tolerance, the food floor) sits beside the function
that applies it, and a band lists what touched it in `adjustments`.

## `fediaf-2025`

FEDIAF, _Nutritional Guidelines for Complete and Complementary Pet Food for Cats
and Dogs_, September 2025, section 7.2.4.2, p. 57.
<https://europeanpetfood.org/wp-content/uploads/2025/09/FEDIAF-Nutritional-Guidelines_2025-ONLINE.pdf>

- Table VII-9, adults, kcal ME per kg^0.67: neutered and/or indoor 52–75;
  active 100.
- Table VII-10, kittens, × MER: up to 4 months 2.0–2.5; 4–9 months 1.75–2.0;
  9–12 months 1.5.
- The table doesn't say which MER the kitten factors multiply. The model uses
  100 × kg^0.67, the adult figure the section's text assumes.
- No intact category (an intact cat fits the first row only if known to be
  indoor), no weight-loss factor, and no senior figures (7.2.3.3 covers dogs
  only).

## `aaha-2014`

Brooks D et al. _2014 AAHA Weight Management Guidelines for Dogs and Cats._
J Am Anim Hosp Assoc 2014;50:1–11. DOI 10.5326/JAAHA-MS-6331. `aaha-2021`
defers to it for the weight-loss protocol.

- Determine Daily Caloric Intake: RER at the estimated ideal weight, then a
  percentage of it; "feeding 80% of ideal-weight RER is effective and well
  tolerated". Any figure is a starting point, adjusted by monitoring.
- Monitoring and Maintenance: most patients tolerate "as low as 60% of RER of
  ideal BW". Below 60 % it warns of nutrient deficiencies, says "cats may also
  have increased risk of hepatic lipidosis", and refers to a nutritionist. This
  is the food floor, `FLOOR_RER_FACTOR` in `food.ts`.
- Monitoring and Maintenance: the desired rate of loss in cats is 0.5–2 % of
  body weight a week. Faster, raise calories 10 %; slower, cut 10–20 %. Follow
  up every 2 weeks until the rate settles, then monthly. The upper end is
  `MAX_WEEKLY_WEIGHT_LOSS` in `weight.ts`: past it, the weight card's trend
  arrow warns even when she is losing toward her target. Too slow is not
  flagged.

### Lose without a target weight (not built)

Lose needs a target weight today. Falling back to her current weight does not
work: 0.8 × RER at her own weight is about what FEDIAF gives for Maintain, so
it is not a deficit. On 30 days of real data, Jazz (6.28 kg) eats 200 kcal a
day against 222 for 0.8 × RER, and Luna (4.34 kg) 157 against 168.

- Determine Daily Caloric Intake gives a second way: "Feed an amount to
  provide 80% of the current caloric intake", for overweight patients "at a
  stable weight with an accurate diet history". The app has that history. It
  would give Jazz 160 kcal and Luna 126, before the floor.
- Building it needs three things. The baseline has to be her intake from
  before Lose was chosen, stored with the setting, or the band drops as she
  eats less. "Current intake" needs a number of days to average over, which the
  guideline does not give. And a model row would read her intake history, where
  every row today reads only her weight.

### Target weight

Why a target weight has no lower bound and is never dropped once set:

- Every figure is measured against ideal weight, never current weight, so
  nothing in the guideline scales with how far she has to go.
- Assess the Patient: each body condition point above 5 of 9 is 10 %
  overweight, and the scale ends at 40 %. Past it there is "no proven method"
  for ideal weight; the advice is to reassess as she loses.
- Monitoring and Maintenance: when the desired loss is achieved, "identify the
  next target weight". A far target is reached in stages, not refused.
- German AJ et al., Front Vet Sci 2023;10:1211543 (abstract and methods only):
  cats more than 40 % above ideal weight got a target at least 10 % above
  ideal, and cats in the study lost up to 41 % of their starting weight.

## `aaha-2021`

Cline MG et al. _2021 AAHA Nutrition and Weight Management Guidelines for Dogs
and Cats._ J Am Anim Hosp Assoc 2021;57:153–174. DOI 10.5326/JAAHA-MS-7232.

- Box 1: RER = 70 × kg^0.75. Feline factors: neutered adult 1.2–1.4, intact
  adult 1.4–1.6, weight loss 0.8, growth 2.5.
- p. 9: weight loss is calculated on ideal weight. Seniors may need more energy,
  with no number given.

## `aaha-aafp-life-stage-2021`

Quimby J et al. _2021 AAHA/AAFP Feline Life Stage Guidelines._ J Am Anim Hosp
Assoc 2021;57:51–72. DOI 10.5326/JAAHA-MS-7189. Also J Feline Med Surg
2021;23(3):211–233.

- p. 53, Table 1: kitten from birth up to 1 year. That is the line between
  `KITTEN` and `ADULT` in `food.ts`, and the only thing taken from here.
- The later stages (young adult 1 through 6, mature adult 7 to 10, senior over 10) are not used: no source in a plan gives separate figures for them. A row
  for one would carry its own age range.
- Not a model: p. 63 gives RER = 30 × kg + 70, young healthy adults × 1,
  mature adults "may be equivalent to RER", and seniors RER "multiplied by a
  factor of 10–20%". The wording is advice to adjust case by case, the senior
  factor has to be guessed at (plus 10–20 %?), and no plan would use it, so
  these figures are not registered.

## `kosmal-2025`

Kosmal PAL, Shoveller AK, Gillies G, Armstrong LE. _Diet format, protein, amino
acids, salt, and osmolytes, as well as water viscosity, affect water
consumption in domestic cats: a scoping review._ J Anim Sci 2026;104:skaf434.
DOI 10.1093/jas/skaf434.

- Abstract: healthy cats drink 23–51 ml/kg of total water a day; cats at
  42–51 ml/kg often had a USG below 1.035. The results give slightly different
  bounds (22.8–51.2, 42.0–52.1); the model uses the abstract's.
- Total water includes food moisture, which is how the app sums intake.
- The 42–51 band is an association in healthy cats, not a validated minimum.
- The NRC's 50–60 ml/kg is based on dogs (introduction).

## `poole-2019`

Poole M, Quimby JM, Hu T, Labelle D, Buhles W. _A double-blind,
placebo-controlled, randomized study to evaluate the weight gain drug,
mirtazapine transdermal ointment, in cats with unintended weight loss._ J Vet
Pharmacol Ther 2019;42(2):179–188. DOI 10.1111/jvp.12738.

- Inclusion criteria: cats had "a documented medical history of ≥5% body weight
  loss without calorie restriction". No time span is given.
- Discussion: a loss of 5 % or more "in a cat with comorbidities is considered
  clinically relevant". It credits this to `aaha-2014`, whose notes here have no
  such figure, so the 5 % is cited to this trial and never to that guideline.
- Wofford JA et al., J Feline Med Surg 2025;27(11), DOI
  10.1177/1098612X251379924, takes the same 5 %, "over the past 3 years", in
  cats with kidney disease.

## `aaha-2024`

Pardo M, Spencer E, et al. _2024 AAHA Fluid Therapy Guidelines for Dogs and
Cats._ J Am Anim Hosp Assoc 2024;60(4):131–163. DOI 10.5326/JAAHA-MS-7444.

- Table 3, p. 137, dehydration by what an examination finds: under 5 % "not
  detectable"; 5–6 % some change in skin turgor; 10–12 % evidence of
  hypovolemia; over 12 % hypovolemic shock, death. It is called an estimate
  only.
- The deficit is counted as body weight × % dehydration, so fluid lost is weight
  lost.
- Table 15, p. 154, signs of fluid overload: "increased body weight (>10%)". It
  is about patients on fluids.

## `biourge-1994`

Biourge VC et al. _Experimental induction of hepatic lipidosis in cats._ Am J
Vet Res 1994;55(9):1291–1302. DOI 10.2460/ajvr.1994.55.09.1291 (abstract only).

- 15 obese cats that ate nothing lost 30–35 % of their weight in 5–7 weeks, and
  12 of them fell ill with hepatic lipidosis. That is about 4–7 % of the
  starting weight a week; the paper gives no weekly figure.
- Biourge V et al., J Nutr 1994;124(7):1094–1103 (abstract only): eight cats,
  33.2 % in 5–6 weeks.

## Sudden weight change

The weight card raises an alarm when the latest weigh-in is far from the week
before it: 5 % down, or 10 % up. `SUDDEN_WEIGHT_LOSS` and `SUDDEN_WEIGHT_GAIN`
are in `weight.ts` and the rule in the API's `suddenWeightChange.ts`.

### A loss: 5 %

**What it rests on.** It is what trials count as real unplanned loss
(`poole-2019`), and where fluid loss first shows on an examination
(`aaha-2024`). A cat that eats nothing loses about that much in a week
(`biourge-1994`), and `aaha-2014` allows 2 % at most even on a diet. So a true
5 % in a week is a cat that has all but stopped eating or is losing fluid, and a
target weight doesn't excuse it.

**What speaks against it.**

- No source gives 5 % in a week. The week is the app's own, and a slower loss is
  left to the trend arrow.
- The 5 % is what trials agreed to enrol at, not a limit tested against
  outcomes.
- Older rules of thumb say 10 %, with no time span: VCA's page on weight loss in
  cats and AAHA's nutritional assessment guidelines (both seen as excerpts).
  Waiting for 10 % in a week would mean waiting for signs of hypovolemia.
- The 2022 ISFM guidelines on the inappetent hospitalised cat (DOI
  10.1177/1098612X221106353) were not available to read. Their excerpts go by
  food intake and give no percentage.

### A gain: 10 %

**What it rests on.** `aaha-2024` lists a gain of more than 10 % among the signs
of fluid overload. Fat doesn't come that fast: the quickest gain found is 17 % in
the first month after castration, about 4 % a week, a mean of six cats quoted in
Wei A et al., J Nutr Sci 2014;3:e37, DOI 10.1017/jns.2014.37.

**What speaks against it.**

- The guideline's figure is for patients on fluids. No study was found that ties
  a cat's weight gain at home to fluid in the chest or belly.
- Hansen B, _Fluid Overload_, Front Vet Sci 2021;8:668688, DOI
  10.3389/fvets.2021.668688, says most studies use "at least 5–10%". The app
  takes the upper end: beyond weight regained, our two cats raised it five times
  at 5 % and once at 10 %.

**What doesn't count as a gain.** Weight regained: a weigh-in no higher than what
she held in the four weeks before that week. Nor a kitten's growth, up to the
12 months `aaha-aafp-life-stage-2021` gives. The four weeks have no source.

### Both ways

**Why the second heaviest day.** The middle of the week sinks along with her and
hides a steady fall: 6 % lost evenly over five days never reached 5 % under it.
The heaviest day lets a single heavy reading raise the alarm. A gain is measured
from the second lightest day for the same reasons. Neither this, the seven days,
nor the three weighed days a reference needs has a source. They were chosen on
our two cats' record from April 2024 to December 2026. A loss was raised 18 times
there: 5 lasted, 3 came partly back and 10 were gone within weeks.

**Why one reading is enough.** A false alarm that a person corrects costs less
than an emergency nobody saw.

**What it can't tell.** No study was found of how far a healthy cat's weight
swings from day to day at home; ours stay within 1.5–1.7 % of their own week on 99
days of 100. The alarm ends by itself about a week after she settles at the new
weight, and it is silent when fewer than three of the days before were weighed.
Silence never means she is well.
