/**
 * The most a cat should lose in a week, as a share of her body weight: the top
 * of the 0.5–2 % `aaha-2014` gives (Monitoring and Maintenance).
 */
export const MAX_WEEKLY_WEIGHT_LOSS = 0.02;

/**
 * The loss within a week that raises the alarm, as a share of her body weight.
 * `poole-2019` counts 5 % as clinically relevant and `aaha-2024` first finds
 * dehydration there; that it falls within a week is the app's own. "Sudden
 * weight change" in `docs/nutrition-sources.md` has the reasoning and what speaks
 * against it.
 */
export const SUDDEN_WEIGHT_LOSS = 0.05;

/**
 * The gain within a week that raises the alarm, as a share of her body weight:
 * the point where `aaha-2024` lists it as a sign of fluid overload. The same
 * notes say why it isn't the 5 % of a loss.
 */
export const SUDDEN_WEIGHT_GAIN = 0.1;

/**
 * A difference smaller than this share of the weight is no difference, over
 * time or from the target. It has no published source: it keeps ordinary
 * day-to-day swings quiet.
 */
export const NEGLIGIBLE_WEIGHT_CHANGE = 0.01;
