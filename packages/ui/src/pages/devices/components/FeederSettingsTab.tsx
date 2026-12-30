import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { UtensilsCrossed } from 'lucide-react';
import { coarseFoodGroup, type GetDeviceResponseDTO } from 'shared';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import { DiscardUnsavedDialog } from '@/components/ui/DiscardUnsavedDialog';
import { MetaLine } from '@/components/ui/MetaLine';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { FormField, FormShell } from '@/components/ui/form';
import { FoodPickerSheet } from '@/components/food-picker/FoodPickerSheet';
import { kcalPerKilogram } from '@/components/food-picker/foodGroups';
import { useDraftForm } from '@/hooks/form';
import { useFoods } from '@/hooks/queries/foodQueries';
import {
  useApplyDeviceSettings,
  useUpdateDevice,
} from '@/hooks/queries/deviceQueries';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import { DeviceSettingsSections } from '@/components/devices/controls/DeviceSettingsSections';
import {
  controlDraftBaseline,
  controlDraftPatch,
  type ControlDraft,
} from '@/lib/deviceControlDraft';
import { deviceConfigSettings } from '@/lib/deviceDetailsTabs';
import {
  mergeFeederFoodCompartmentsIntoConfig,
  readFeederFoodAssignments,
  resolveFeederFoodCompartments,
} from './feederFoodCompartmentsRegistry';
import './FeederSettingsTab.css';

interface FeederSettingsTabProps {
  device: GetDeviceResponseDTO;
  onDirtyChange?: (dirty: boolean) => void;
}

type FoodAssignments = Record<string, number | null>;

/**
 * Everything the feeder's Settings tab writes, in one draft.
 *
 * Keyed by section so a second section is a key here rather than a second
 * form: the tab commits once, and a section that grew its own Save would put
 * the user in front of two of them with no way to tell which owns what.
 */
interface FeederSettingsDraft {
  foodAssignments: FoodAssignments;
  /** The feeder's own settings, written to the device rather than stored here. */
  deviceSettings: ControlDraft;
}

/**
 * The feeder's Settings tab: one form, one commit row, the way the Camera tab
 * carries its source and capture sections under a single Save.
 */
const FeederSettingsTab: React.FC<FeederSettingsTabProps> = ({
  device,
  onDirtyChange,
}) => {
  const { t } = useTranslation();
  const {
    data: foods = [],
    isLoading: isLoadingFoods,
    isLoadingError: isFoodsError,
  } = useFoods();
  const updateDevice = useUpdateDevice(device.id);
  const applySettings = useApplyDeviceSettings(device.id);
  const deviceSettings = React.useMemo(
    () => deviceConfigSettings(device),
    [device],
  );
  const [invalidKeys, setInvalidKeys] = React.useState<string[]>([]);

  const compartments = React.useMemo(
    () => resolveFeederFoodCompartments(device),
    [device],
  );

  const compartmentOrder = React.useMemo(
    () => compartments.map((row) => row.id),
    [compartments],
  );

  /*
   * Give every rendered compartment an explicit entry, `null` when unlinked, so
   * the baseline carries the same keys the draft will. A stored config only has
   * entries for linked compartments, so without this, picking a food and then
   * setting it back to "unlinked" compares `{"0":null}` against `{}` and the
   * tab reads as dirty forever — enabling Save and guarding navigation on a
   * form that is visually untouched.
   */
  const baseline = React.useMemo((): FeederSettingsDraft => {
    const stored = new Map(readFeederFoodAssignments(device.config));
    return {
      foodAssignments: Object.fromEntries(
        compartmentOrder.map((id) => [id, stored.get(id) ?? null]),
      ),
      deviceSettings: controlDraftBaseline(deviceSettings),
    };
  }, [device.config, compartmentOrder, deviceSettings]);

  const baselineKey = JSON.stringify(baseline);
  const { draft, patchDraft, isDirty, commit, requestReset, discardConfirm } =
    useDraftForm(baseline, { baselineKey });

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  // A discarded draft takes its refused fields with it.
  React.useEffect(() => {
    if (!isDirty) setInvalidKeys([]);
  }, [isDirty]);

  const foodsById = React.useMemo(
    () => new Map(foods.map((food) => [food.id, food])),
    [foods],
  );

  const [pickerCompartment, setPickerCompartment] = React.useState<
    string | null
  >(null);

  /* Assigning only fills the field. The tab's one Save is what writes it —
     the same bargain every other section on this page makes. */
  const handleCompartmentChange = (
    compartmentId: string,
    foodId: number | null,
  ) => {
    patchDraft({
      foodAssignments: {
        ...draft.foodAssignments,
        [compartmentId]: foodId,
      },
    });
    setPickerCompartment(null);
  };

  const openCompartment =
    compartments.find((row) => row.id === pickerCompartment) ?? null;

  /*
   * The picker stays mounted while it closes — a sheet needs to be on screen
   * to animate off it — so the compartment it was opened for outlives the
   * selection by the length of that exit. Only the id is held: the row itself
   * is re-derived, so a draft edit mid-animation cannot show stale copy.
   */
  const [shownCompartmentId, setShownCompartmentId] = React.useState<
    string | null
  >(pickerCompartment);
  if (pickerCompartment != null && pickerCompartment !== shownCompartmentId) {
    setShownCompartmentId(pickerCompartment);
  }
  const shownCompartment =
    compartments.find((row) => row.id === shownCompartmentId) ?? null;

  const compartmentLabel = (
    compartment: (typeof compartments)[number],
  ): string =>
    compartment.labelKey === 'devices.feeder.food_compartment_numbered'
      ? t(compartment.labelKey, { number: compartment.id })
      : t(compartment.labelKey);

  /*
   * One Save, two destinations: food attribution is stored here, the feeder's
   * own settings go to the device. Each is sent only when it changed, and the
   * draft is accepted once both have landed. The device goes first, because
   * saving the device row restarts its controller and would cut short a write
   * still waiting on the device to confirm.
   */
  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isDirty) return;

    const { patch, invalid } = controlDraftPatch(
      deviceSettings,
      baseline.deviceSettings,
      draft.deviceSettings,
    );
    setInvalidKeys(invalid);
    if (invalid.length > 0) return;

    const foodsChanged =
      JSON.stringify(draft.foodAssignments) !==
      JSON.stringify(baseline.foodAssignments);
    const save = async () => {
      if (Object.keys(patch).length > 0) {
        await applySettings.mutateAsync(patch);
      }
      if (foodsChanged) {
        const config = mergeFeederFoodCompartmentsIntoConfig(
          device.config,
          new Map(Object.entries(draft.foodAssignments)),
          compartmentOrder,
        );
        await updateDevice.mutateAsync({ config });
      }
    };
    save().then(
      () => commit(),
      () => {},
    );
  };

  const isSaving = updateDevice.isPending || applySettings.isPending;
  const saveError = updateDevice.isError
    ? t('devices.feeder.food_compartment_save_error')
    : applySettings.isError
      ? deviceWriteErrorMessage(
          applySettings.error,
          t,
          t('devices.controls.save_failed'),
        )
      : null;

  const hasFoods = !isLoadingFoods && foods.length > 0;
  /* A feeder whose settings say what each bowl holds records the food
     itself, so the separate food-by-compartment section would be a second
     way to set the same thing. */
  const ownsFoods = deviceSettings.some(
    (setting) => setting.type.kind === 'compartments',
  );
  const foodsNote = () => {
    if (isLoadingFoods) return t('common.loading');
    if (isFoodsError) return t('common.could_not_load');
    return (
      <>
        {t('devices.feeder.food_compartment_no_foods')}{' '}
        <Link to="/settings">{t('settings.foods')}</Link>
      </>
    );
  };
  const foodsEmpty = (
    <Card>
      <CardContent>
        <p className="feeder-settings-muted">{foodsNote()}</p>
      </CardContent>
    </Card>
  );

  /*
   * No form until there is something to edit, so the tab does not show a Save
   * with nothing behind it — the same call the Camera tab makes when there is
   * no camera to link.
   */
  if (!hasFoods && deviceSettings.length === 0) {
    return (
      <div className="feeder-settings-tab">
        <SectionHeader
          size="compact"
          className="first"
          icon={<UtensilsCrossed aria-hidden="true" />}
          subtitle={t('devices.feeder.food_compartment_settings_help')}
        >
          {t('devices.feeder.food_compartment_settings_title')}
        </SectionHeader>
        {foodsEmpty}
      </div>
    );
  }

  return (
    <div className="feeder-settings-tab">
      <FormShell
        onSubmit={handleSubmit}
        error={saveError}
        actions={{
          onCancel: requestReset,
          cancelLabel: t('common.cancel'),
          submitLabel: t('common.save'),
          isSubmitting: isSaving,
          submitDisabled: !isDirty,
        }}
      >
        {ownsFoods ? null : (
          <>
            <SectionHeader
              size="compact"
              className="first"
              icon={<UtensilsCrossed aria-hidden="true" />}
              subtitle={t('devices.feeder.food_compartment_settings_help')}
            >
              {t('devices.feeder.food_compartment_settings_title')}
            </SectionHeader>
            {hasFoods ? (
              <Card>
                <CardContent>
                  <div className="feeder-settings-compartments">
                    {compartments.map((compartment) => {
                      const current = draft.foodAssignments[compartment.id];
                      const food =
                        current != null
                          ? (foodsById.get(current) ?? null)
                          : null;
                      const label = compartmentLabel(compartment);
                      const density = food ? kcalPerKilogram(food) : null;

                      return (
                        <FormField key={compartment.id} label={label}>
                          <CardList variant="bare">
                            <CardListItem
                              icon={<UtensilsCrossed aria-hidden="true" />}
                              iconTone={food ? 'primary' : 'muted'}
                              trailing={
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    setPickerCompartment(compartment.id)
                                  }
                                  disabled={isSaving}
                                  /* On a multi-bowl feeder every button says the same
                             word, so the name has to carry which bowl it
                             belongs to. On a single-bowl one there is nothing
                             to tell apart, and naming it would only produce
                             "Change the food in Food". */
                                  aria-label={
                                    compartments.length > 1
                                      ? t(
                                          food
                                            ? 'devices.feeder.food_compartment_change_aria'
                                            : 'devices.feeder.food_compartment_choose_aria',
                                          { compartment: label },
                                        )
                                      : undefined
                                  }
                                >
                                  {t(
                                    food
                                      ? 'devices.feeder.food_compartment_change'
                                      : 'devices.feeder.food_compartment_choose',
                                  )}
                                </Button>
                              }
                            >
                              <CardListContent
                                title={
                                  food
                                    ? food.name
                                    : t(
                                        'devices.feeder.food_compartment_unlinked',
                                      )
                                }
                                description={
                                  food ? (
                                    <MetaLine
                                      nowrap
                                      parts={[
                                        food.brand,
                                        t(
                                          `food_picker.group_${coarseFoodGroup(food.food_type)}_short`,
                                        ),
                                        density != null
                                          ? t('food_picker.kcal_per_kg', {
                                              value: density,
                                            })
                                          : null,
                                      ]}
                                    />
                                  ) : (
                                    t('devices.feeder.food_compartment_hint')
                                  )
                                }
                              />
                            </CardListItem>
                          </CardList>
                        </FormField>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ) : (
              foodsEmpty
            )}
          </>
        )}

        <DeviceSettingsSections
          settings={deviceSettings}
          draft={draft.deviceSettings}
          onChange={(key, value) => {
            setInvalidKeys((keys) => keys.filter((k) => k !== key));
            patchDraft({
              deviceSettings: { ...draft.deviceSettings, [key]: value },
            });
          }}
          invalidKeys={invalidKeys}
          disabled={isSaving}
          accountId={device.provider_account_id}
        />
      </FormShell>

      {/* Outside the form: the picker fills a field, it does not submit one. */}
      {shownCompartment && (
        <FoodPickerSheet
          open={openCompartment !== null}
          onOpenChange={(next) => !next && setPickerCompartment(null)}
          title={compartmentLabel(shownCompartment)}
          foods={foods}
          selectedFoodId={draft.foodAssignments[shownCompartment.id] ?? null}
          noneLabel={t('devices.feeder.food_compartment_unlinked')}
          noneHint={t('devices.feeder.food_compartment_none_desc')}
          onPick={(foodId) =>
            handleCompartmentChange(shownCompartment.id, foodId)
          }
        />
      )}

      <DiscardUnsavedDialog {...discardConfirm} />
    </div>
  );
};

export default FeederSettingsTab;
