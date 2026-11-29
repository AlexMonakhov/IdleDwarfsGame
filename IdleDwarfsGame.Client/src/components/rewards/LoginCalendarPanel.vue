<script lang="ts" setup>
import { soundService } from '@/services/soundService/SoundService';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { AxiosError } from 'axios';
import { useI18n } from 'vue-i18n';
import GemButton from '@/components/common/GemButton.vue';
import TimerBadge from '@/components/common/TimerBadge.vue';
import LoadingCrystal from '@/components/loading/LoadingCrystal.vue';
import GlassButton from '@/components/common/GlassButton.vue';
import { rewardEntries } from './rewardEntries';
import { grantedText } from './rewardText';
import AchievementsApiService from '@/services/apiServices/AchievementsApiService';
import { useRewards } from '@/composables/UseRewards';
import { useResources } from '@/composables/UseResources';
import { formatCountdown } from '@/components/events/eventShared';
import { IconCheck, IconFlame } from '@/components/icons/ui';
import type { LoginCalendarInfo, LoginDayInfo } from '@/models/types/Achievements';

// Календарь входов: 28 дней, каждый день подряд — следующая награда, к концу недели и цикла всё лучше.
// Пропуск обнуляет цикл (сервер: Services/LoginCalendar.cs)
const { t, te, locale } = useI18n();
const { calendar, setCalendar, refreshAchievements } = useRewards();
const { set: setResources } = useResources();

const loading = ref(false);
const busy = ref(false);
const message = ref<{ text: string; error: boolean } | null>(null);

const errorText = (error: unknown, fallback: string) => {
    const data = (error as AxiosError<{ code?: string; message?: string }>).response?.data;
    if (data?.code && te(`achievements.errors.${data.code}`)) return t(`achievements.errors.${data.code}`);
    return data?.message ?? fallback;
};

/* ===== Время ===== */
const now = ref(Date.now());
let clockOffset = 0;
let ticker = 0;
const msLeft = computed(() => (calendar.value ? new Date(calendar.value.resetAt).getTime() - (now.value + clockOffset) : 0));

const apply = (next: LoginCalendarInfo) => {
    clockOffset = new Date(next.serverTime).getTime() - Date.now();
    now.value = Date.now();
    setCalendar(next);
    setResources(next.resources);
};

const load = async () => {
    loading.value = true;
    try {
        apply(await AchievementsApiService.getCalendar());
    } catch (error) {
        message.value = { text: errorText(error, t('achievements.loadError')), error: true };
    } finally {
        loading.value = false;
    }
};

const claim = async () => {
    if (busy.value) return;
    busy.value = true;
    message.value = null;
    try {
        const result = await AchievementsApiService.claimCalendar();
        const big = result.calendar.days.find(day => day.day === result.calendar.day)?.big;
        soundService.play(big ? 'calendar_claim_big' : 'calendar_claim');
        apply(result.calendar);
        message.value = { text: t('achievements.claimed', { reward: grantedText(result.granted) }), error: false };
        // Дни входа и серия — тоже достижения
        refreshAchievements();
    } catch (error) {
        message.value = { text: errorText(error, t('achievements.actionError')), error: true };
        await load();
    } finally {
        busy.value = false;
    }
};

onMounted(() => {
    load();
    ticker = window.setInterval(() => {
        now.value = Date.now();
        // Наступили новые сутки — открылась следующая награда
        if (calendar.value && !loading.value && !busy.value && msLeft.value <= 0) load();
    }, 1000);
});

onBeforeUnmount(() => window.clearInterval(ticker));

/* ===== Вид ===== */
// Сияние недель: 1 — синее, 2 — фиолетовое, 3 — золотое, 4 — красное
const WEEK_COLORS = ['#60a5fa', '#c084fc', '#fbbf24', '#ef4444'];
// Остальные дни — нейтральное серое стекло
const NEUTRAL_COLOR = '#94a3b8';

const weeks = computed(() => {
    const days = calendar.value?.days ?? [];
    const rows: LoginDayInfo[][] = [];
    for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7));
    return rows;
});

const canClaim = computed(() => !!calendar.value && !calendar.value.claimedToday);

// Что лежит в награде дня — значки карточки. Опыт не показываем: он идёт вместе с золотом
const format = (value: number) => value.toLocaleString(locale.value);
const entriesOf = (day: LoginDayInfo) => rewardEntries(t, day.reward, { rainbowCoins: day.rainbowCoins, elderSeals: day.elderSeals });
</script>

<template>
    <div class="login-calendar">
        <div v-if="message" class="login-message" :class="{ 'login-message-error': message.error }">{{ message.text }}</div>

        <LoadingCrystal v-if="loading && !calendar" />

        <template v-else-if="calendar">
            <section class="login-head">
                <div class="login-head-text">
                    <span class="login-title">{{ t('loginCalendar.title', { cycle: calendar.cycle }) }}</span>
                    <span class="login-hint">
                        {{ calendar.missedDaysAllowed > 0
                            ? t('loginCalendar.hintGrace', { days: calendar.missedDaysAllowed })
                            : t('loginCalendar.hint') }}
                    </span>
                </div>
                <span class="login-streak" v-tooltip="t('loginCalendar.bestStreak', { best: calendar.bestStreak, total: calendar.totalDays })">
                    <IconFlame /> {{ t('loginCalendar.streak', { days: calendar.streak }) }}
                </span>
                <TimerBadge
                    v-if="calendar.claimedToday"
                    class="login-timer"
                    v-tooltip="t('loginCalendar.resetHint')"
                    :text="t('loginCalendar.nextIn', { time: formatCountdown(msLeft, t('fixedShop.day')) })"
                />
                <GemButton v-else class="login-claim" color="green" :disabled="busy" @click="claim">
                    {{ t('loginCalendar.claim', { day: calendar.day }) }}
                </GemButton>
            </section>

            <p v-if="calendar.broken && !calendar.claimedToday" class="login-broken">{{ t('loginCalendar.broken') }}</p>

            <div class="login-grid">
                <template v-for="(week, w) in weeks" :key="w">
                    <template v-for="day in week" :key="day.day">
                        <!-- Полученный день: карточки нет, на её месте вдавленная ячейка с галочкой -->
                        <div v-if="day.claimed" class="login-slot">
                            <span class="login-day-check"><IconCheck size="100%" /></span>
                        </div>
                        <!-- Кнопка — только день, который можно забрать: на недоступной кнопке звук наведения молчит -->
                        <component
                            :is="day.today && canClaim ? 'button' : 'div'"
                            v-else
                            :type="day.today && canClaim ? 'button' : undefined"
                            class="loot-tile login-day"
                            data-sound-hover="ui_hover_card"
                            :class="{
                                'login-day-today': day.today,
                                'login-day-big': day.big,
                            }"
                            :style="{ '--rarity-color': day.big ? WEEK_COLORS[w % WEEK_COLORS.length] : NEUTRAL_COLOR }"
                            :disabled="day.today && canClaim ? busy : undefined"
                            @click="day.today && canClaim && claim()"
                        >
                            <span v-if="day.big" class="login-day-rays"></span>
                            <GlassButton tag="span" class="loot-tile-glass login-day-glass">
                                <span class="login-day-number">{{ t('loginCalendar.day', { day: day.day }) }}</span>
                                <span class="login-day-rewards" :class="`login-day-rewards-${Math.min(entriesOf(day).length, 3)}`">
                                    <span v-for="entry in entriesOf(day)" :key="entry.key" class="login-day-entry" v-tooltip="entry.tooltip">
                                        <span class="login-day-icon"><component :is="entry.icon" size="100%" /></span>
                                        <span class="login-day-amount" :style="{ color: `color-mix(in srgb, ${entry.color} 40%, #fff)` }">×{{ format(entry.amount) }}</span>
                                    </span>
                                </span>
                            </GlassButton>
                        </component>
                    </template>
                </template>
            </div>
        </template>
    </div>
</template>

<style scoped src="@/components/inventory/lootTile.css"></style>

<style scoped>
.login-calendar {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    row-gap: 12px;
    min-height: 0;
    padding: 4px 6px 10px;
    font-family: 'Arial', sans-serif;
    color: #f8fafc;
}

.login-message {
    color: #bbf7d0;
    font-size: 13px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.login-message-error {
    color: #ffb4b4;
}

.login-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px 18px;
    padding: 12px 16px;
    border-radius: 14px;
    background: rgba(0, 0, 0, 0.3);
    box-shadow: inset 0 0 10px rgba(0, 0, 0, 0.6);
}

.login-head-text {
    display: flex;
    flex-direction: column;
    row-gap: 4px;
    flex: 1;
    min-width: 200px;
}

.login-title {
    color: #fde68a;
    font-size: 16px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.login-hint {
    color: #cbd5e1;
    font-size: 12px;
}

.login-streak {
    display: inline-flex;
    align-items: center;
    column-gap: 6px;
    color: #fdba74;
    font-size: 15px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
    --split-icon-primary: #fb923c;
    --split-icon-secondary: #9a3412;
}

.login-broken {
    margin: 0;
    color: #fca5a5;
    font-size: 13px;
    font-style: italic;
}

.login-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    grid-template-rows: repeat(4, minmax(72px, 1fr));
    gap: 12px;
    padding: 10px;
}

/* Карточка дня — как карточка предмета (lootTile.css): металлическая оправа, стекло цвета недели */
.loot-tile.login-day {
    --glass-alpha: 18%;
    z-index: 1;
    width: auto;
    min-height: 0;
    padding: 6px;
    border: none;
    color: inherit;
    font: inherit;
    cursor: default;
}

.loot-tile.login-day::before {
    padding: 6px;
}

.loot-tile.login-day:not(.login-day-today):hover {
    transform: none;
    box-shadow:
        0 4px 3px 2px #181717,
        0 3px 12px 2px rgba(0, 0, 0, 0.6);
}

/* Последний день недели: стекло плотнее, а под карточкой — подсветка цвета недели.
   Ореол и медленно вращающиеся лучи лежат позади карточки и выходят за её край; соседние карточки — поверх */
.loot-tile.login-day-big {
    --glass-alpha: 40%;
    z-index: 0;
    box-shadow:
        0 4px 3px 2px #181717,
        0 0 10px 2px color-mix(in srgb, var(--rarity-color) 60%, transparent);
}

/* Свет под карточкой — того же контура, только больше и размыт. Заливка просвечивает сквозь стекло,
   и вся карточка горит цветом недели */
.loot-tile.login-day-big::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: radial-gradient(closest-side, color-mix(in srgb, var(--rarity-color) 85%, #fff) 0%, color-mix(in srgb, var(--rarity-color) 60%, transparent) 60%, color-mix(in srgb, var(--rarity-color) 35%, transparent) 100%);
    box-shadow:
        0 0 16px 6px var(--rarity-color),
        0 0 36px 14px color-mix(in srgb, var(--rarity-color) 65%, transparent),
        0 0 60px 22px color-mix(in srgb, var(--rarity-color) 30%, transparent);
    pointer-events: none;
    animation: login-backlight 2.6s ease-in-out infinite;
}

/* Лучи из-за карточки: медленно вращаются, гаснут к краям */
.login-day-rays {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 180%;
    aspect-ratio: 1;
    z-index: -2;
    translate: -50% -50%;
    border-radius: 50%;
    background: repeating-conic-gradient(from 0deg,
        color-mix(in srgb, var(--rarity-color) 70%, #fff) 0deg 6deg,
        transparent 10deg 26deg);
    -webkit-mask: radial-gradient(closest-side, transparent 42%, #000 55%, transparent 100%);
    mask: radial-gradient(closest-side, transparent 42%, #000 55%, transparent 100%);
    opacity: 0.55;
    pointer-events: none;
    animation: login-rays 20s linear infinite;
}

.loot-tile.login-day-today {
    cursor: pointer;
    box-shadow:
        0 4px 3px 2px #181717,
        0 0 0 2px #fde68a,
        0 0 16px 3px rgba(253, 224, 71, 0.55);
    animation: login-pulse 1.4s ease-in-out infinite;
}

.loot-tile.login-day-today:disabled {
    cursor: default;
}

/* Полученный день: пустое вдавленное место из-под карточки, по центру объёмная галочка */
.login-slot {
    display: grid;
    place-items: center;
    min-height: 0;
    border-radius: 14px;
    background: radial-gradient(ellipse at 50% 60%, rgba(22, 101, 52, 0.22) 0%, rgba(0, 0, 0, 0.42) 70%);
    box-shadow:
        inset 0 6px 10px rgba(0, 0, 0, 0.85),
        inset 0 -2px 3px rgba(255, 255, 255, 0.07),
        inset 0 0 0 1px rgba(0, 0, 0, 0.6),
        0 1px 0 rgba(255, 255, 255, 0.12);
    container-type: size;
}

.loot-tile .login-day-glass {
    justify-content: center;
    padding: 4px;
    /* Значки подстраиваются под размер стекла */
    container-type: size;
}

.login-day-number {
    position: absolute;
    top: 4px;
    left: 0;
    right: 0;
    color: #e2e8f0;
    font-size: clamp(9px, 11cqmin, 12px);
    font-weight: bold;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}

.login-day-big .login-day-number {
    color: #fde68a;
}

.login-day-rewards {
    display: flex;
    align-items: center;
    justify-content: center;
    column-gap: 2px;
    width: 100%;
    margin-top: clamp(8px, 10cqmin, 14px);
    --icon-size: min(54cqmin, 64px);
}

.login-day-rewards-2 {
    --icon-size: min(38cqw, 52cqh, 52px);
}

.login-day-rewards-3 {
    --icon-size: min(28cqw, 44cqh, 44px);
}

.login-day-entry {
    display: flex;
    flex-direction: column;
    align-items: center;
    row-gap: 2px;
    min-width: 0;
}

.login-day-icon {
    width: var(--icon-size);
    height: var(--icon-size);
    filter:
        drop-shadow(0 1px 0 rgba(0, 0, 0, 0.9))
        drop-shadow(0 4px 3px rgba(0, 0, 0, 0.6))
        drop-shadow(0 0 6px color-mix(in srgb, var(--rarity-color) 60%, transparent));
}

.login-day-icon > :deep(svg) {
    display: block;
}

.login-day-amount {
    font-size: clamp(10px, calc(var(--icon-size) * 0.3), 16px);
    font-weight: 800;
    line-height: 1;
    white-space: nowrap;
}

.login-day-check {
    width: min(58cqmin, 72px);
    height: min(58cqmin, 72px);
    --split-icon-primary: #4ade80;
    --split-icon-secondary: #16a34a;
    filter:
        drop-shadow(0 1px 0 #052e16)
        drop-shadow(0 -1px 0 rgba(187, 247, 208, 0.7))
        drop-shadow(0 5px 4px rgba(0, 0, 0, 0.75))
        drop-shadow(0 0 10px rgba(74, 222, 128, 0.65));
    animation: login-check-in 0.45s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.login-day-check > :deep(svg) {
    display: block;
}

@keyframes login-pulse {
    50% { transform: scale(1.04); }
}

@keyframes login-backlight {
    0%, 100% { opacity: 0.8; }
    50% { opacity: 1; scale: 1.03; }
}

@keyframes login-rays {
    to { rotate: 360deg; }
}

@keyframes login-check-in {
    from { transform: scale(0.3); opacity: 0; }
}

@media (max-width: 760px) {
    .login-grid {
        gap: 6px;
    }

    .loot-tile.login-day,
    .loot-tile.login-day::before {
        padding: 4px;
    }

    .login-day-rays {
        width: 140%;
    }
}
</style>
