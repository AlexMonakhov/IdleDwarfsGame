<script lang="ts" setup>
import { soundService } from '@/services/soundService/SoundService';
import TimerBadge from '@/components/common/TimerBadge.vue';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { AxiosError } from 'axios';
import { useI18n } from 'vue-i18n';
import GemButton from '@/components/common/GemButton.vue';
import QuestsApiService from '@/services/apiServices/QuestsApiService';
import { useQuests } from '@/composables/UseQuests';
import { useResources } from '@/composables/UseResources';
import { EVENT_CURRENCY_ICONS, formatCountdown } from '@/components/events/eventShared';
import { chestLabel } from '@/i18n';
import { IconCheck, IconCoin, IconElderSeal, IconExperience, IconRainbowCoin, IconRefresh, IconStar } from '@/components/icons/ui';
import type { QuestBoard, QuestClaimResult, QuestInfo, QuestMilestoneInfo } from '@/models/types/Quests';
import LoadingCrystal from '@/components/loading/LoadingCrystal.vue';
import GlassButton from '@/components/common/GlassButton.vue';
import RewardTiles from '@/components/rewards/RewardTiles.vue';
import { rewardEntries, type RewardEntry } from '@/components/rewards/rewardEntries';
import { CURRENCY_COLORS } from '@/components/mail/mailCurrencies';

// Доска ежедневных заданий: шкала очков с порогами наград и пять заданий. Прогресс копится от любых действий
// в игре; выполненное задание забирается кнопкой — его очки идут в шкалу, пороги шкалы забираются отдельно
const { t, te, locale } = useI18n();
const { board, set: setBoard, refresh } = useQuests();
const { set: setResources } = useResources();

const loading = ref(false);
const busy = ref(false);
const message = ref<{ text: string; error: boolean } | null>(null);

const format = (value: number) => value.toLocaleString(locale.value);

const errorText = (error: unknown, fallback: string) => {
    const data = (error as AxiosError<{ code?: string; message?: string }>).response?.data;
    if (data?.code && te(`quests.errors.${data.code}`)) return t(`quests.errors.${data.code}`);
    return data?.message ?? fallback;
};

/* ===== Время ===== */
const now = ref(Date.now());
let clockOffset = 0;
let ticker = 0;

const msLeft = computed(() => (board.value ? new Date(board.value.resetAt).getTime() - (now.value + clockOffset) : 0));

/* ===== Загрузка и действия ===== */
const apply = (next: QuestBoard) => {
    clockOffset = new Date(next.serverTime).getTime() - Date.now();
    now.value = Date.now();
    setBoard(next);
    setResources(next.resources);
};

const load = async () => {
    loading.value = true;
    try {
        apply(await QuestsApiService.get());
    } catch (error) {
        message.value = { text: errorText(error, t('quests.loadError')), error: true };
    } finally {
        loading.value = false;
    }
};

const run = async (action: () => Promise<void>) => {
    if (busy.value) return;
    busy.value = true;
    message.value = null;
    try {
        await action();
    } catch (error) {
        message.value = { text: errorText(error, t('quests.actionError')), error: true };
        await load();
    } finally {
        busy.value = false;
    }
};

// Что получено — одной строкой для сообщения
const rewardText = (result: QuestClaimResult) => {
    const parts: string[] = [];
    if (result.elderSeals) parts.push(t('quests.reward.seals', { amount: format(result.elderSeals) }));
    if (result.eventCurrency) parts.push(t('quests.reward.event', { amount: format(result.eventCurrency) }));
    if (result.reward.gold) parts.push(t('quests.reward.gold', { amount: format(result.reward.gold) }));
    if (result.reward.experience) parts.push(t('quests.reward.experience', { amount: format(result.reward.experience) }));
    parts.push(...result.reward.chests.map(chest => chestLabel(chest)));
    return parts.join(', ');
};

const claim = (quest: QuestInfo) => run(async () => {
    const result = await QuestsApiService.claim(quest.id);
    soundService.play('reward_claim');
    apply(result.board);
    message.value = { text: t('quests.claimed', { reward: rewardText(result) }), error: false };
});

const claimMilestone = (milestone: QuestMilestoneInfo) => run(async () => {
    const result = await QuestsApiService.claimMilestone(milestone.index);
    soundService.play('reward_claim');
    apply(result.board);
    message.value = { text: t('quests.claimed', { reward: rewardText(result) }), error: false };
});

const reroll = (quest: QuestInfo) => run(async () => {
    apply(await QuestsApiService.reroll(quest.id));
    soundService.play('reroll');
    message.value = { text: t('quests.rerolled'), error: false };
});

onMounted(() => {
    load();
    ticker = window.setInterval(() => {
        now.value = Date.now();
        // Наступили новые сутки — на сервере уже новая доска
        if (board.value && !loading.value && !busy.value && msLeft.value <= 0) load();
    }, 1000);
});

onBeforeUnmount(() => {
    window.clearInterval(ticker);
    // Значок на кнопке — по свежей доске
    refresh();
});

/* ===== Вид ===== */
const fill = computed(() => (board.value ? Math.min(100, (board.value.points / board.value.maxPoints) * 100) : 0));
const milestoneLeft = (milestone: QuestMilestoneInfo) => (board.value ? (milestone.points / board.value.maxPoints) * 100 : 0);

const eventIcon = computed(() => (board.value?.event ? EVENT_CURRENCY_ICONS[board.value.event.kind] : null));

const canReroll = computed(() => !!board.value
    && (board.value.freeReroll || (board.value.resources.rainbowCoins ?? 0) >= board.value.rerollCost));

// Цвет строки — по сложности
const DIFFICULTY_COLORS: Record<string, string> = { Easy: '#4ade80', Medium: '#60a5fa', Hard: '#c084fc' };
const starCount = (quest: QuestInfo) => (quest.difficulty === 'Easy' ? 1 : quest.difficulty === 'Medium' ? 2 : 3);

const questEntries = (quest: QuestInfo): RewardEntry[] => {
    const list: RewardEntry[] = [
        { key: 'points', icon: IconStar, amount: quest.points, tooltip: t('quests.pointsHint'), color: '#fde68a' },
        { key: 'seals', icon: IconElderSeal, amount: quest.elderSeals, tooltip: t('resources.elderSeals'), color: CURRENCY_COLORS.ElderSeals },
    ];
    if (quest.eventCurrency && eventIcon.value) {
        list.push({ key: 'event', icon: eventIcon.value, amount: quest.eventCurrency, tooltip: t(`events.kinds.${board.value?.event?.kind}.name`), color: CURRENCY_COLORS.EventCurrency });
    }
    if (quest.gold) list.push({ key: 'gold', icon: IconCoin, amount: quest.gold, tooltip: t('resources.gold'), color: CURRENCY_COLORS.Gold });
    if (quest.experience) list.push({ key: 'exp', icon: IconExperience, amount: quest.experience, tooltip: t('resources.experience'), color: CURRENCY_COLORS.Experience });
    return list;
};

// Награда порога мини-карточками: сундуки, печати, золото, валюта события
const milestoneEntries = (milestone: QuestMilestoneInfo): RewardEntry[] => {
    const list = rewardEntries(t, milestone.reward, { elderSeals: milestone.elderSeals });
    if (milestone.eventCurrency && eventIcon.value) {
        list.push({ key: 'event', icon: eventIcon.value, amount: milestone.eventCurrency, tooltip: t(`events.kinds.${board.value?.event?.kind}.name`), color: CURRENCY_COLORS.EventCurrency });
    }
    return list;
};
// Цвет подсветки порога растёт к концу шкалы: зелёный → синий → фиолетовый → золотой → красный
const MILESTONE_COLORS = ['#4ade80', '#60a5fa', '#c084fc', '#fbbf24', '#ef4444'];
const milestoneReady = (milestone: QuestMilestoneInfo) => milestone.reached && !milestone.claimed;

const questText = (quest: QuestInfo) => (te(`quests.templates.${quest.key}`)
    ? t(`quests.templates.${quest.key}`, { target: format(quest.target) })
    : quest.key);
</script>

<template>
    <div class="quest-board">
        <div v-if="message" class="quest-message" :class="{ 'quest-message-error': message.error }">{{ message.text }}</div>

        <LoadingCrystal v-if="loading && !board" />

        <template v-else-if="board">
            <!-- ===== Шкала очков ===== -->
            <section class="quest-bar-section">
                <div class="quest-bar-head">
                    <span class="quest-points"><IconStar /> {{ t('quests.points', { points: board.points, max: board.maxPoints }) }}</span>
                    <span v-if="board.event" class="quest-event-note">
                        <component :is="eventIcon" /> {{ t('quests.eventNote', { event: t(`events.kinds.${board.event.kind}.name`) }) }}
                    </span>
                    <TimerBadge
                        class="quest-timer"
                        v-tooltip="t('quests.resetHint')"
                        :text="t('quests.resetIn', { time: formatCountdown(msLeft, t('fixedShop.day')) })"
                    />
                </div>

                <div class="quest-bar">
                    <div class="quest-bar-fill" :style="{ width: `${fill}%` }" />
                    <!-- Порог — карточка на шкале. Кнопка — только тот, что можно забрать:
                         на недоступной кнопке молчит звук наведения -->
                    <component
                        :is="milestoneReady(milestone) ? 'button' : 'div'"
                        v-for="milestone in board.milestones"
                        :key="milestone.index"
                        :type="milestoneReady(milestone) ? 'button' : undefined"
                        class="quest-milestone"
                        data-sound-hover="ui_hover_card"
                        :class="{
                            'quest-milestone-ready': milestoneReady(milestone),
                            'quest-milestone-claimed': milestone.claimed,
                        }"
                        :style="{ left: `${milestoneLeft(milestone)}%`, '--rarity-color': MILESTONE_COLORS[milestone.index % MILESTONE_COLORS.length] }"
                        :disabled="milestoneReady(milestone) ? busy : undefined"
                        @click="milestoneReady(milestone) && claimMilestone(milestone)"
                    >
                        <!-- Забран: пустое углубление с галочкой -->
                        <span v-if="milestone.claimed" class="quest-milestone-slot"><IconCheck size="30px" /></span>
                        <template v-else>
                            <span v-if="milestoneReady(milestone)" class="quest-milestone-rays"></span>
                            <span class="quest-milestone-card">
                                <GlassButton tag="span" class="quest-milestone-glass">
                                    <span
                                        v-for="entry in milestoneEntries(milestone)"
                                        :key="entry.key"
                                        class="quest-milestone-entry"
                                        :class="`quest-milestone-entries-${Math.min(milestoneEntries(milestone).length, 3)}`"
                                        v-tooltip="entry.tooltip"
                                    >
                                        <span class="quest-milestone-icon"><component :is="entry.icon" size="100%" /></span>
                                        <span class="quest-milestone-amount">×{{ format(entry.amount ?? 1) }}</span>
                                    </span>
                                </GlassButton>
                            </span>
                        </template>
                        <span class="quest-milestone-points">{{ milestone.points }}</span>
                    </component>
                </div>
            </section>

            <!-- ===== Задания ===== -->
            <ul class="quest-list">
                <li
                    v-for="quest in board.quests"
                    :key="quest.id"
                    class="reward-row"
                    :class="{ 'reward-row-ready': quest.completed && !quest.claimed, 'reward-row-done': quest.claimed }"
                    :style="{ '--row-color': DIFFICULTY_COLORS[quest.difficulty] ?? '#94a3b8' }"
                >
                    <GlassButton tag="div" class="reward-row-glass">
                        <span class="reward-row-medal" v-tooltip="t(`quests.difficulty.${quest.difficulty}`)">
                            <span class="reward-row-medal-icon" :class="`quest-stars-${starCount(quest)}`">
                                <IconCheck v-if="quest.claimed" size="34px" />
                                <IconStar v-for="n in starCount(quest)" v-else :key="n" class="quest-star" />
                            </span>
                        </span>

                        <div class="reward-row-body">
                            <span class="reward-row-title">{{ questText(quest) }}</span>
                            <div v-if="!quest.claimed" class="reward-row-progress">
                                <div class="reward-row-progress-fill" :style="{ width: `${Math.min(100, (quest.progress / quest.target) * 100)}%` }" />
                                <span class="reward-row-progress-text">{{ format(quest.progress) }} / {{ format(quest.target) }}</span>
                            </div>
                        </div>

                        <RewardTiles v-if="!quest.claimed" class="reward-row-tiles" :entries="questEntries(quest)" />

                        <div class="reward-row-actions">
                            <span v-if="quest.claimed" class="reward-row-done-label">{{ t('quests.done') }}</span>
                            <GemButton
                                v-else
                                :color="'green'"
                                :disabled="!quest.completed || busy"
                                @click="claim(quest)"
                            >{{ t('quests.claim') }}</GemButton>
                            <GemButton
                                v-if="!quest.claimed && !quest.completed"
                                :color="'blue'"
                                :disabled="!canReroll || busy"
                                v-tooltip="board.freeReroll ? t('quests.rerollFree') : t('quests.rerollPaid', { cost: board.rerollCost })"
                                :aria-label="board.freeReroll ? t('quests.rerollFree') : t('quests.rerollPaid', { cost: board.rerollCost })"
                                @click="reroll(quest)"
                            >
                                <IconRefresh />
                                <span v-if="!board.freeReroll" class="quest-reroll-cost"><IconRainbowCoin /> {{ board.rerollCost }}</span>
                            </GemButton>
                        </div>
                    </GlassButton>
                </li>
            </ul>
        </template>
    </div>
</template>

<style scoped>
.quest-board {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    row-gap: 14px;
    padding: 4px 6px 10px;
    font-family: 'Arial', sans-serif;
    color: #f8fafc;
}

.quest-message {
    color: #bbf7d0;
    font-size: 13px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.quest-message-error {
    color: #ffb4b4;
}

.quest-hint {
    color: #cbd5e1;
    font-size: 13px;
}

/* ===== Шкала ===== */
.quest-bar-section {
    display: flex;
    flex-direction: column;
    row-gap: 10px;
    padding: 12px 16px 14px;
    border-radius: 14px;
    background: rgba(0, 0, 0, 0.3);
    box-shadow: inset 0 0 10px rgba(0, 0, 0, 0.6);
}

.quest-bar-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 16px;
}

.quest-points {
    display: inline-flex;
    align-items: center;
    column-gap: 6px;
    color: #fde68a;
    font-size: 16px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.quest-event-note {
    display: inline-flex;
    align-items: center;
    column-gap: 6px;
    color: #fcd34d;
    font-size: 13px;
    font-style: italic;
}

.quest-timer {
    margin-left: auto;
}

/* Шкала: утопленный жёлоб с глянцевой золотой заливкой; пороги-карточки сидят прямо на ней */
.quest-bar {
    position: relative;
    height: 20px;
    margin: 44px 46px 50px 14px;
    border-radius: 10px;
    background: rgba(0, 0, 0, 0.55);
    box-shadow:
        inset 0 3px 5px rgba(0, 0, 0, 0.9),
        inset 0 0 0 1px rgba(0, 0, 0, 0.6),
        0 1px 0 rgba(255, 255, 255, 0.14);
}

.quest-bar-fill {
    height: 100%;
    border-radius: inherit;
    background:
        linear-gradient(to bottom, rgba(255, 255, 255, 0.5) 0%, rgba(255, 255, 255, 0.05) 50%, rgba(0, 0, 0, 0.2) 100%),
        linear-gradient(to right, #b45309, #fbbf24);
    box-shadow: 0 0 12px rgba(251, 191, 36, 0.6);
    transition: width 0.4s ease;
}

/* Порог: карточка как у календаря входов — металлическое кольцо, стекло цвета порога,
   под карточкой свет того же цвета. Число очков — плашкой снизу */
.quest-milestone {
    position: absolute;
    top: 50%;
    height: 74px;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: default;
}

.quest-milestone-ready {
    cursor: pointer;
}

.quest-milestone-card {
    --glass-top: color-mix(in srgb, var(--rarity-color) 34%, transparent);
    --glass-mid: color-mix(in srgb, var(--rarity-color) 24%, transparent);
    --glass-bottom: color-mix(in srgb, var(--rarity-color) 14%, rgba(10, 14, 24, 0.5));
    position: relative;
    isolation: isolate;
    display: flex;
    min-width: 64px;
    height: 100%;
    box-sizing: border-box;
    padding: 5px;
    border-radius: 12px;
    box-shadow: 0 4px 3px 1px #181717;
}

/* Металл кольцом */
.quest-milestone-card::before {
    content: '';
    position: absolute;
    inset: 0;
    padding: 5px;
    border-radius: inherit;
    background: var(--metalic-background);
    box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.8);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    mask-composite: exclude;
    z-index: 1;
    pointer-events: none;
}

/* Свет под карточкой: заливка просвечивает сквозь стекло, ореол — вокруг */
.quest-milestone-card::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: radial-gradient(closest-side, color-mix(in srgb, var(--rarity-color) 70%, #fff) 0%, color-mix(in srgb, var(--rarity-color) 45%, transparent) 65%, color-mix(in srgb, var(--rarity-color) 25%, transparent) 100%);
    box-shadow:
        0 0 8px 2px color-mix(in srgb, var(--rarity-color) 70%, transparent),
        0 0 20px 5px color-mix(in srgb, var(--rarity-color) 35%, transparent);
    pointer-events: none;
}

.quest-milestone-card .quest-milestone-glass {
    --glass-glow: color-mix(in srgb, var(--rarity-color) 45%, transparent);
    flex: 1;
    min-width: 0;
    min-height: 0;
    flex-direction: row;
    column-gap: 5px;
    padding: 5px 7px;
    border-radius: 7px;
    box-shadow:
        0 0 0 2px var(--rarity-color),
        0 0 0 3px #333,
        inset 0 2px 1px rgba(255, 255, 255, 0.35),
        inset 0 -4px 8px rgba(0, 0, 0, 0.3),
        inset 0 0 14px var(--glass-glow);
}

/* Блик по форме стекла и слабее; пробегающего отблеска нет */
.quest-milestone-card .quest-milestone-glass::before {
    border-radius: 5px 5px 50% 50% / 5px 5px 30% 30%;
    opacity: 0.35;
}

.quest-milestone-card .quest-milestone-glass::after {
    display: none;
}

.quest-milestone-glass > * {
    position: relative;
    z-index: 1;
}

.quest-milestone-entry {
    display: flex;
    flex-direction: column;
    align-items: center;
    row-gap: 1px;
    --icon-size: 30px;
}

.quest-milestone-entries-2 {
    --icon-size: 26px;
}

.quest-milestone-entries-3 {
    --icon-size: 24px;
}

.quest-milestone-icon {
    width: var(--icon-size);
    height: var(--icon-size);
    filter:
        drop-shadow(0 1px 0 rgba(0, 0, 0, 0.9))
        drop-shadow(0 3px 2px rgba(0, 0, 0, 0.6))
        drop-shadow(0 0 5px color-mix(in srgb, var(--rarity-color) 60%, transparent));
}

.quest-milestone-icon > :deep(svg) {
    display: block;
}

.quest-milestone-amount {
    color: #fff;
    font-size: 11px;
    font-weight: 800;
    line-height: 1;
    white-space: nowrap;
    text-shadow: var(--text-outline, 1px 1px 0 rgba(0, 0, 0, 0.9));
}

/* Очки порога — плашка на нижнем краю карточки */
.quest-milestone-points {
    position: absolute;
    bottom: -9px;
    left: 50%;
    z-index: 2;
    translate: -50% 0;
    min-width: 30px;
    padding: 2px 7px;
    box-sizing: border-box;
    border-radius: 999px;
    background: linear-gradient(to bottom, #334155, #0f172a);
    box-shadow:
        0 0 0 1px var(--rarity-color),
        0 0 0 2px #111,
        inset 0 1px 1px rgba(255, 255, 255, 0.25),
        0 2px 3px rgba(0, 0, 0, 0.7);
    color: #f8fafc;
    font-size: 11px;
    font-weight: bold;
    line-height: 1.2;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.9);
}

.quest-milestone:not(.quest-milestone-claimed):hover .quest-milestone-glass {
    --glass-glow: color-mix(in srgb, var(--rarity-color) 80%, transparent);
}

/* Можно забрать: карточка и свет под ней пульсируют, за ней вращаются лучи */
.quest-milestone-ready .quest-milestone-card {
    animation: quest-milestone-pulse 1.3s ease-in-out infinite;
}

.quest-milestone-ready .quest-milestone-card::after {
    animation: quest-milestone-glow 1.3s ease-in-out infinite;
}

.quest-milestone-ready .quest-milestone-points {
    background: linear-gradient(to bottom, #fde68a, #f59e0b);
    color: #451a03;
    text-shadow: 0 1px 0 rgba(255, 255, 255, 0.4);
}

/* Лучи из-за карточки: два слоя мягких лучей (сужаются к краям) вращаются навстречу друг другу,
   в центре — мягкое сияние; всё гаснет к краю и дышит вместе с карточкой */
.quest-milestone-rays {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 230%;
    aspect-ratio: 1;
    z-index: -1;
    translate: -50% -50%;
    border-radius: 50%;
    background: radial-gradient(closest-side, color-mix(in srgb, var(--rarity-color) 55%, transparent) 0%, transparent 45%);
    -webkit-mask: radial-gradient(closest-side, #000 22%, rgba(0, 0, 0, 0.55) 46%, transparent 74%);
    mask: radial-gradient(closest-side, #000 22%, rgba(0, 0, 0, 0.55) 46%, transparent 74%);
    pointer-events: none;
    animation: quest-rays-breathe 1.3s ease-in-out infinite;
}

.quest-milestone-rays::before,
.quest-milestone-rays::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
}

.quest-milestone-rays::before {
    background: repeating-conic-gradient(from 0deg,
        transparent 0deg,
        color-mix(in srgb, var(--rarity-color) 75%, #fff) 4deg,
        transparent 9deg,
        transparent 22.5deg);
    filter: blur(1.5px);
    animation: quest-rays 26s linear infinite;
}

.quest-milestone-rays::after {
    background: repeating-conic-gradient(from 11deg,
        transparent 0deg,
        color-mix(in srgb, var(--rarity-color) 60%, transparent) 3deg,
        transparent 7deg,
        transparent 30deg);
    filter: blur(2px);
    opacity: 0.8;
    animation: quest-rays 40s linear infinite reverse;
}

/* Забран: карточки нет — вдавленное место с зелёной галочкой */
.quest-milestone-slot {
    width: 60px;
    height: 66px;
    display: grid;
    place-items: center;
    border-radius: 12px;
    background: radial-gradient(circle at 50% 60%, rgba(22, 101, 52, 0.4) 0%, rgba(0, 0, 0, 0.55) 70%);
    box-shadow:
        inset 0 6px 10px rgba(0, 0, 0, 0.85),
        inset 0 -2px 3px rgba(255, 255, 255, 0.08),
        inset 0 0 0 1px rgba(0, 0, 0, 0.6),
        0 1px 0 rgba(255, 255, 255, 0.14);
    --split-icon-primary: #4ade80;
    --split-icon-secondary: #16a34a;
}

.quest-milestone-slot > :deep(svg) {
    filter:
        drop-shadow(0 1px 0 #052e16)
        drop-shadow(0 -1px 0 rgba(187, 247, 208, 0.7))
        drop-shadow(0 4px 3px rgba(0, 0, 0, 0.75))
        drop-shadow(0 0 8px rgba(74, 222, 128, 0.6));
}

.quest-milestone-claimed .quest-milestone-points {
    bottom: -1px;
    --rarity-color: #4ade80;
    background: linear-gradient(to bottom, #166534, #052e16);
    color: #bbf7d0;
}

@media (max-width: 760px) {
    .quest-bar {
        margin: 38px 36px 44px 10px;
    }

    .quest-milestone {
        height: 58px;
    }

    .quest-milestone-card {
        min-width: 48px;
    }

    .quest-milestone-card .quest-milestone-glass {
        column-gap: 2px;
        padding: 4px;
    }

    .quest-milestone-slot {
        width: 48px;
        height: 52px;
    }

    .quest-milestone-entry {
        --icon-size: 22px;
    }

    .quest-milestone-entries-2,
    .quest-milestone-entries-3 {
        --icon-size: 16px;
    }

    .quest-milestone-amount {
        font-size: 9px;
    }
}

@keyframes quest-milestone-pulse {
    50% { scale: 1.08; }
}

@keyframes quest-milestone-glow {
    50% {
        box-shadow:
            0 0 16px 5px var(--rarity-color),
            0 0 36px 12px color-mix(in srgb, var(--rarity-color) 55%, transparent);
    }
}

@keyframes quest-rays-breathe {
    0%, 100% { opacity: 0.7; }
    50% { opacity: 1; }
}

@keyframes quest-rays {
    to { rotate: 360deg; }
}

/* ===== Задания ===== */
.quest-list {
    display: flex;
    flex-direction: column;
    row-gap: 12px;
    margin: 0;
    padding: 4px;
    list-style: none;
}

/* Звёзды сложности в медальоне: одна — крупная, две — рядом, три — треугольником */
.quest-star {
    font-size: 30px;
}

.quest-stars-1 .quest-star {
    font-size: 40px;
}

.quest-stars-2 {
    column-gap: 0;
}

.quest-stars-2 .quest-star {
    font-size: 28px;
}

.quest-stars-3 {
    display: grid;
    grid-template-columns: repeat(2, auto);
    justify-items: center;
    width: 52px;
}

.quest-stars-3 .quest-star {
    font-size: 24px;
}

.quest-stars-3 .quest-star:first-child {
    grid-column: 1 / -1;
    margin-bottom: -4px;
}

.quest-reroll-cost {
    display: inline-flex;
    align-items: center;
    column-gap: 2px;
}

</style>

<style scoped src="@/components/rewards/rewardRow.css"></style>
