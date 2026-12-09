/**
 * The route-detail fields shared by the add-route wizard's "details" step and
 * the correction form: vehicle type, code, name, endpoints, via roads, operator,
 * headway and length.
 *
 * Ids and hints match the old single-page form; the correction form passes its
 * landmarks textarea as a `landmarks` slot so its field order is unchanged,
 * while the wizard leaves the slot out because step 1 collects the stops.
 */
import type { ReactNode } from 'react';
import { useCopy } from '../../i18n';
import type { CommunityDraft, CommunityMode } from '../../lib/community';
import {
  INPUT_CLASS,
  TextAreaField,
  TextField,
  linesToList,
  parseNumber,
} from './fields';

export interface RouteFieldsProps {
  draft: CommunityDraft;
  update: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  /** Localised error for a field, or `undefined` while errors stay hidden. */
  errorText: (field: string) => string | undefined;
  /** Correction mode swaps the hints for "blank = unchanged". */
  correction: boolean;
  /** Slot rendered after the via-roads field (the correction form's landmarks). */
  landmarks?: ReactNode;
  /** Hint under the endpoints grid; the wizard explains the auto-fill here. */
  endpointsHint?: string;
  /**
   * The terminals the route line already fixed. When present the endpoints are
   * shown as derived text instead of inputs: the line step owns them, and two
   * editable copies would let the map and the payload disagree.
   */
  endpointsDerived?: { from: string; to: string };
  /**
   * False when the caller renders {@link ServiceFields} itself (inside its
   * "more details" disclosure) so the basic fields stay short.
   */
  showService?: boolean;
}

/** The optional service fields, split out so a flow can defer them. */
export interface ServiceFieldsProps {
  draft: CommunityDraft;
  update: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  errorText: (field: string) => string | undefined;
}

export function RouteFields({
  draft,
  update,
  errorText,
  correction,
  landmarks,
  endpointsHint,
  endpointsDerived,
  showService = true,
}: RouteFieldsProps) {
  const { t } = useCopy();

  return (
    <>
      <div>
        <label htmlFor="contribute-mode" className="text-sm font-medium text-ink">
          {t('contribute.mode')}
        </label>
        <select
          id="contribute-mode"
          value={draft.mode}
          onChange={(event) => update('mode', event.currentTarget.value as CommunityMode)}
          className={INPUT_CLASS}
        >
          <option value="jeepney">{t('contribute.modeJeepney')}</option>
          <option value="uv-express">{t('contribute.modeUvExpress')}</option>
          <option value="bus">{t('contribute.modeBus')}</option>
        </select>
      </div>
      <TextField
        id="contribute-code"
        label={t('contribute.code')}
        value={draft.code}
        onChange={(value) => update('code', value)}
        hint={correction ? t('contribute.codeCorrectionHint') : t('contribute.codeHint')}
        error={errorText('code')}
        autoComplete="off"
      />
      <TextField
        id="contribute-name"
        label={t('contribute.name')}
        value={draft.name}
        onChange={(value) => update('name', value)}
        hint={correction ? t('contribute.nameCorrectionHint') : t('contribute.nameHint')}
        error={errorText('name')}
      />
      <div>
        <p className="text-sm font-medium text-ink">{t('contribute.endpointsLegend')}</p>
        {endpointsDerived !== undefined ? (
          <>
            <p id="contribute-endpoints-hint" className="mt-0.5 text-xs leading-relaxed text-ink-faint">
              {t('contribute.endpointsDerived')}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink">
              <span className="rounded-md bg-canvas px-2 py-1 font-semibold">
                {endpointsDerived.from === '' ? t('contribute.slotEmptyStart') : endpointsDerived.from}
              </span>
              <span aria-hidden="true" className="text-ink-faint">
                →
              </span>
              <span className="rounded-md bg-canvas px-2 py-1 font-semibold">
                {endpointsDerived.to === '' ? t('contribute.slotEmptyEnd') : endpointsDerived.to}
              </span>
            </p>
          </>
        ) : (
          <>
        {endpointsHint !== undefined ? (
          <p id="contribute-endpoints-hint" className="mt-0.5 text-xs leading-relaxed text-ink-faint">
            {endpointsHint}
          </p>
        ) : null}
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          <div>
            <label
              htmlFor="contribute-endpoints"
              className="text-xs font-medium text-ink-soft"
            >
              {t('contribute.endpointFrom')}
            </label>
            <input
              id="contribute-endpoints"
              type="text"
              value={draft.endpoints[0]}
              onChange={(event) =>
                update('endpoints', [event.currentTarget.value, draft.endpoints[1]])
              }
              aria-invalid={errorText('endpoints') !== undefined}
              aria-describedby={endpointsHint !== undefined ? 'contribute-endpoints-hint' : undefined}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label
              htmlFor="contribute-endpoint-to"
              className="text-xs font-medium text-ink-soft"
            >
              {t('contribute.endpointTo')}
            </label>
            <input
              id="contribute-endpoint-to"
              type="text"
              value={draft.endpoints[1]}
              onChange={(event) =>
                update('endpoints', [draft.endpoints[0], event.currentTarget.value])
              }
              aria-invalid={errorText('endpoints') !== undefined}
              aria-describedby={endpointsHint !== undefined ? 'contribute-endpoints-hint' : undefined}
              className={INPUT_CLASS}
            />
          </div>
        </div>
        {errorText('endpoints') !== undefined ? (
          <p className="mt-1 text-xs font-medium text-danger">{errorText('endpoints')}</p>
        ) : null}
          </>
        )}
      </div>
      <TextAreaField
        id="contribute-via-roads"
        label={t('contribute.viaRoads')}
        value={draft.viaRoads.join('\n')}
        onChange={(value) => update('viaRoads', linesToList(value))}
        hint={t('contribute.viaRoadsHint')}
        error={errorText('viaRoads')}
        rows={2}
      />
      {landmarks}
      {showService ? (
        <ServiceFields draft={draft} update={update} errorText={errorText} />
      ) : null}
    </>
  );
}

/** Operator, headway and length: the fields a rider usually does not know. */
export function ServiceFields({ draft, update, errorText }: ServiceFieldsProps) {
  const { t } = useCopy();

  return (
    <>
      <TextField
        id="contribute-operator"
        label={t('contribute.operator')}
        value={draft.operator ?? ''}
        onChange={(value) => update('operator', value.trim() === '' ? null : value)}
        hint={t('contribute.operatorHint')}
        error={errorText('operator')}
      />
      <div className="grid gap-2 sm:grid-cols-3">
        <TextField
          id="contribute-headway-peak"
          label={t('contribute.headwayPeak')}
          value={draft.headwayPeakMin === null ? '' : String(draft.headwayPeakMin)}
          onChange={(value) => update('headwayPeakMin', parseNumber(value))}
          hint={t('contribute.numberHint')}
          error={errorText('headwayPeakMin')}
          type="number"
          inputMode="numeric"
        />
        <TextField
          id="contribute-headway-offpeak"
          label={t('contribute.headwayOffpeak')}
          value={draft.headwayOffpeakMin === null ? '' : String(draft.headwayOffpeakMin)}
          onChange={(value) => update('headwayOffpeakMin', parseNumber(value))}
          hint={t('contribute.numberHint')}
          error={errorText('headwayOffpeakMin')}
          type="number"
          inputMode="numeric"
        />
        <TextField
          id="contribute-typical-length"
          label={t('contribute.typicalLength')}
          value={draft.typicalLengthKm === null ? '' : String(draft.typicalLengthKm)}
          onChange={(value) => update('typicalLengthKm', parseNumber(value))}
          hint={t('contribute.numberHint')}
          error={errorText('typicalLengthKm')}
          type="number"
        />
      </div>
    </>
  );
}
