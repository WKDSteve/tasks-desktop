<script lang="ts">
  // The sections of the side bar of the area Office, by the view beside it: the calendars and the worktime have a small
  // month, the calendar what it shows and of whom, the meetings and the contacts what narrows their list. The view
  // reads it from the same place (`officeSide`).
  import type { App } from '../lib/app.svelte';
  import { setTimeLayer, timeLayer } from '../lib/calendarTime.svelte';
  import { contactsText } from '../lib/contactsTexts';
  import { translate, type Key } from '../lib/i18n';
  import { meetingsText } from '../lib/meetingsTexts';
  import { officeSide } from '../lib/officeSide.svelte';
  import type { SideId } from '../lib/sideBar';
  import { groupLabel, LEARNING, offeredGroups, typeWords } from '../lib/timeTypes';
  import SmallMonth from './SmallMonth.svelte';

  let { app, section, onopened }: { app: App; section: SideId; onopened?: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const side = $derived(officeSide(app));
  const place = $derived(side.placeOf(app.view));

  const layer = $derived(timeLayer(app));
  const showTime = $derived(layer.on && layer.shown);
  const timeType = $derived(layer.type === LEARNING && !app.canStudyTime ? '' : layer.type);
  // While the choice of the type asks for all further training its layer is on, and only that choice ends it.
  const learning = $derived(app.canTimeEntries && showTime && timeType === LEARNING);
  const SERVICES = ['teams', 'zoom', 'meet', 'webex', 'jitsi'];
</script>

{#snippet choice(label: string, hint: string, every: string, values: readonly string[], value: string, set: (value: string) => void, name: string)}
  <label class="field" data-hint={hint}>
    <span>{label}</span>
    <select {value} onchange={(e) => set(e.currentTarget.value)} data-office-choice={name}>
      <option value="">{every}</option>
      {#each values as v (v)}<option value={v}>{v}</option>{/each}
    </select>
  </label>
{/snippet}

{#if section === 'month'}
  {#if place}<SmallMonth {app} {place} {onopened} />{/if}
{:else if section === 'show'}
  <div class="part">
    {#if app.canMeetings}
      <label class="check" data-hint={t('hint.form.calendar.meetings')}>
        <input type="checkbox" bind:checked={side.showMeetings} data-calendar-meetings />
        <span>{t('calendar.meetings')}</span>
      </label>
    {/if}
    {#if app.canTimeEntries && layer.on}
      <label class="check" data-hint={t('hint.form.calendar.time')}>
        <input type="checkbox" checked={showTime} onchange={(e) => setTimeLayer(app, { shown: e.currentTarget.checked })} data-calendar-time />
        <span>{t('time.layer')}</span>
      </label>
    {/if}
    {#if app.canStudyTime}
      <label class="check" data-hint={t(learning ? 'hint.form.calendar.study.filter' : 'hint.form.calendar.study')}>
        <input type="checkbox" checked={app.studyShown || learning} disabled={learning} onchange={(e) => app.setStudyShown(e.currentTarget.checked)} data-calendar-study />
        <span>{t('time.study')}</span>
      </label>
    {/if}
    {#if app.canTimeEntries && layer.on}
      <label class="field" data-hint={t('hint.form.calendar.time_type')}>
        <span>{t('time.filter')}</span>
        <select value={timeType} onchange={(e) => setTimeLayer(app, { type: e.currentTarget.value })} disabled={!showTime} data-calendar-time-type>
          <option value="">{t('time.filter.all')}</option>
          {#if app.canStudyTime}<option value={LEARNING}>{t('time.filter.learning')}</option>{/if}
          {#each offeredGroups(app.timeBook, timeType === '' ? side.usedTypes : new Set([...side.usedTypes, timeType])) as group (group.category ?? '')}
            <optgroup label={groupLabel(app.timeBook, group.category, app.lang, (x) => t(`time.group.${x}` as Key))}>
              {#each group.types as info (info.name)}<option value={info.name}>{typeWords(app.timeBook, info.name, app.lang, t('time.type.unknown'))}</option>{/each}
            </optgroup>
          {/each}
        </select>
      </label>
    {/if}
  </div>
{:else if section === 'people'}
  <div class="part">
    <label class="field" data-hint={t('hint.form.calendar.people')}>
      <span>{t('calendar.filter.people')}</span>
      <select bind:value={side.calendarFilter.people} disabled={!side.showMeetings} data-calendar-people>
        {#each ['any', 'with', 'without'] as p (p)}<option value={p}>{t(`calendar.filter.people.${p}` as Key)}</option>{/each}
      </select>
    </label>
    <label class="field" data-hint={t('hint.form.calendar.place')}>
      <span>{t('calendar.filter.place')}</span>
      <select bind:value={side.calendarFilter.place} disabled={!side.showMeetings} data-calendar-place>
        {#each ['all', 'online', 'in_person'] as p (p)}<option value={p}>{t(`calendar.filter.place.${p}` as Key)}</option>{/each}
        {#each SERVICES as service (service)}<option value={service}>{t(`meeting.service.${service}` as Key)}</option>{/each}
      </select>
    </label>
  </div>
{:else if app.view === 'contacts'}
  <div class="part">
    {@render choice(contactsText(app.lang, 'contacts.org'), contactsText(app.lang, 'contacts.org.hint'), contactsText(app.lang, 'contacts.org.all'), side.contactChoices.orgs, side.contactFilter.org, (v) => (side.contactFilter.org = v), 'org')}
    {@render choice(contactsText(app.lang, 'contacts.tag'), contactsText(app.lang, 'contacts.tag.hint'), contactsText(app.lang, 'contacts.tag.all'), side.contactChoices.tags, side.contactFilter.tag, (v) => (side.contactFilter.tag = v), 'tag')}
    {@render choice(contactsText(app.lang, 'contacts.area'), contactsText(app.lang, 'contacts.area.hint'), contactsText(app.lang, 'contacts.area.all'), side.contactChoices.areas, side.contactFilter.area, (v) => (side.contactFilter.area = v), 'area')}
  </div>
{:else}
  <div class="part">
    {@render choice(meetingsText(app.lang, 'meetings.area'), meetingsText(app.lang, 'meetings.area.hint'), meetingsText(app.lang, 'meetings.area.all'), side.meetingChoices.areas, side.meetingFilter.area, (v) => (side.meetingFilter.area = v), 'area')}
    {@render choice(meetingsText(app.lang, 'meetings.tag'), meetingsText(app.lang, 'meetings.tag.hint'), meetingsText(app.lang, 'meetings.tag.all'), side.meetingChoices.tags, side.meetingFilter.tag, (v) => (side.meetingFilter.tag = v), 'tag')}
    <label class="field" data-hint={t('hint.form.calendar.people')}>
      <span>{meetingsText(app.lang, 'meetings.people')}</span>
      <select bind:value={side.meetingFilter.people} data-office-choice="people">
        {#each ['any', 'with', 'without'] as p (p)}<option value={p}>{t(`calendar.filter.people.${p}` as Key)}</option>{/each}
      </select>
    </label>
    <label class="check" data-hint={meetingsText(app.lang, 'meetings.online.hint')}>
      <input type="checkbox" checked={side.meetingFilter.place === 'online'} onchange={(e) => (side.meetingFilter.place = e.currentTarget.checked ? 'online' : 'all')} data-office-choice="online" />
      <span>{meetingsText(app.lang, 'meetings.online')}</span>
    </label>
  </div>
{/if}

<style>
  .part {
    display: grid;
    /* not wider than the side bar, however long an option of a select is */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    padding: 0.1rem 0.6rem 0.6rem;
    font-size: 0.85rem;
  }
  .field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.15rem;
    min-inline-size: 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  select {
    max-inline-size: 100%;
  }
  @media (pointer: coarse) {
    .check {
      min-block-size: 2.75rem;
    }
  }
</style>
