<script lang="ts" setup>
import { soundService } from '@/services/soundService/SoundService';
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue';
import { emitTutorialEvent } from '@/tutorial/events';
import { useTutorial } from '@/composables/UseTutorial';
import HeroFilters from '@/components/inventory/HeroFilters.vue';
import { useHeroFilters } from '@/composables/UseHeroFilters';
import { AxiosError } from 'axios';
import { useI18n } from 'vue-i18n';
import ModalComponent from '@/components/common/ModalComponent.vue';
import GemButton from '@/components/common/GemButton.vue';
import HeroCard from '@/components/inventory/HeroCard.vue';
import MineCostView from './MineCostView.vue';
import { mineColor, oreImage } from './miningArt';
import MiningApiService from '@/services/apiServices/MiningApiService';
import HeroesApiService from '@/services/apiServices/HeroesApiService';
import { HeroInfo, isBusy } from '@/models/types/Heroes';
import {
    MineInfo,
    MineUpgrade,
    MineUpgradeInfo,
    MiningActionResult,
    MiningError,
    MiningWallet,
    canAfford,
    digEnergyNow,
    formatPerClick,
    storedNow,
} from '@/models/types/Mining';
import { vDragScroll } from '@/directives/dragScroll';
import { vPauseOffscreen } from '@/directives/pauseOffscreen';
import MineResourceIcon from './MineResourceIcon.vue';
import { IconCrate, IconHourglass, IconLock, IconMinecart, IconPickaxe } from '@/components/icons/ui';

// Окно шахты: слева жила (клик — добыча) и дворф со складом, справа улучшения
const props = defineProps<{
    modelValue: boolean;
    mine: MineInfo;
    wallet: MiningWallet;
    dwarfUnlockLevel: number;
    // Сила кирки (MiningBoard): запас кликов на все шахты и сколько восстанавливается в час
    digEnergyMax: number;
    digEnergyPerHour: number;
    // Время сервера (мс) — по нему досчитываем склад и силу кирки
    serverNow: number;
}>();
const emit = defineEmits<{
    (e: 'update:modelValue', value: boolean): void;
    (e: 'changed', result: MiningActionResult): void;
    (e: 'wallet', wallet: MiningWallet): void;
    // Сервер отказал — данные устарели, месту шахт стоит их перечитать
    (e: 'stale'): void;
}>();

const { t, te, locale } = useI18n();

const open = computed({
    get: () => props.modelValue,
    set: value => emit('update:modelValue', value),
});

const color = computed(() => mineColor(props.mine.type));
const ore = computed(() => oreImage(props.mine.type));
const name = computed(() => t(`mining.types.${props.mine.type}`));

const format = (value: number) =>
    value.toLocaleString(locale.value, { maximumFractionDigits: Number.isInteger(value) ? 0 : 1 });

const message = ref<{ text: string; error: boolean } | null>(null);
const busy = ref<string | null>(null);

const errorText = (error: unknown) => {
    const code = (error as AxiosError<{ code?: MiningError }>).response?.data?.code;
    return code && te(`mining.errors.${code}`) ? t(`mining.errors.${code}`) : t('mining.actionError');
};

// Запросы к шахте идут по одному: иначе пачка кликов и улучшение поспорили бы за версию шахты
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(request: () => Promise<T>): Promise<T> {
    const next = queue.then(request);
    queue = next.catch(() => undefined);
    return next;
}

/* ===== Герои ===== */
const heroes = ref<HeroInfo[]>([]);

const loadHeroes = async () => {
    try {
        heroes.value = await HeroesApiService.getMyHeroes();
    } catch {
        // Без списка героев просто не будет выбора дворфа
    }
};

// Места шахты: открытые — с дворфом или пустые, закрытые — откроются на nextSlotLevel и дальше
interface DwarfPlace {
    key: string;
    heroId: string | null;
    hero: HeroInfo | null;
    open: boolean;
}

const places = computed<DwarfPlace[]>(() => Array.from({ length: props.mine.maxDwarves }, (_, index) => {
    const heroId = props.mine.heroIds[index] ?? null;
    return {
        key: heroId ?? `place-${index}`,
        heroId,
        hero: heroId ? heroes.value.find(h => h.id === heroId) ?? null : null,
        open: index < props.mine.dwarfSlots,
    };
}));

const hasFreePlace = computed(() => props.mine.heroIds.length < props.mine.dwarfSlots);

// Выбор дворфа: свободное место открывает справа (на месте улучшений) панель со списком — как список героев в алтаре.
// Мест не осталось — панель закрывается сама
const picking = ref(false);
watch(hasFreePlace, free => { if (!free) picking.value = false; });
const firstFreeKey = computed(() => places.value.find(place => !place.heroId && place.open)?.key ?? null);

// В шахту идут свободные герои из инвентаря: не из отряда, не в экспедиции и не в другой шахте
// Фильтры по стихии и рангу — поверх свободных героев
const freeHeroes = computed(() => heroes.value.filter(h => h.placeInSquad === null && !isBusy(h)));
const { element: elementFilter, rank: rankFilter, filtered: filteredCandidates } = useHeroFilters(freeHeroes);

const candidates = computed(() => [...filteredCandidates.value]
    .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name)));

/* ===== Добыча кликами ===== */
const MAX_BATCH = 50;
const FLUSH_MS = 1000;
const FLOAT_MS = 900;

// Клики, ещё не отправленные на сервер, и отправленные, но без ответа: пока ответа нет, сила кирки и доля жилы
// уже показываются с их учётом — иначе полоска прыгала бы назад между пачками
const pendingClicks = ref(0);
const sentClicks = ref(0);
let flushTimer = 0;

interface FloatNumber { id: number; amount: number; x: number; y: number }
const floats = ref<FloatNumber[]>([]);
let floatId = 0;
// Удар по жиле — короткая анимация через Web Animations: перезапуск ключом пересоздавал бы кристалл,
// и его заливка прыгала бы вместо плавного подъёма
const oreArt = ref<HTMLElement | null>(null);
const HIT_KEYFRAMES = [
    { transform: 'scale(1)' },
    { transform: 'scale(0.9) rotate(-3deg)', offset: 0.4 },
    { transform: 'scale(1)' },
];

// Сила кирки сейчас, с учётом ещё не подтверждённых кликов
const energy = computed(() => Math.max(0,
    digEnergyNow(props.wallet, props.digEnergyMax, props.digEnergyPerHour, props.serverNow) - pendingClicks.value - sentClicks.value));
const energyLeft = computed(() => Math.floor(energy.value));
const tired = computed(() => energyLeft.value < 1);
// Через сколько минут кирка снова сможет ударить
const tiredMinutes = computed(() => Math.max(1, Math.ceil(((1 - energy.value) / props.digEnergyPerHour) * 60)));

// Доля следующей штуки, набранная кликами (у кристаллов клик даёт меньше единицы)
const veinProgress = computed(() => {
    const total = props.mine.digProgress + (pendingClicks.value + sentClicks.value) * props.mine.perClick;
    return total - Math.floor(total);
});
const fractionalClick = computed(() => props.mine.perClick < 1);

const formatClick = (amount: number) => formatPerClick(amount, locale.value);

const dig = (event: MouseEvent) => {
    // Кирка устала — клик не засчитается, и анимации удара нет
    if (tired.value) {
        message.value = { text: t('mining.dig.tired', { minutes: tiredMinutes.value }), error: true };
        soundService.play('ui_click_disabled');
        return;
    }
    pendingClicks.value++;
    soundService.play('mine_dig');
    oreArt.value?.animate(HIT_KEYFRAMES, { duration: 180, easing: 'ease-out' });

    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const float = { id: ++floatId, amount: props.mine.perClick, x: event.clientX - rect.left, y: event.clientY - rect.top };
    floats.value = [...floats.value, float];
    window.setTimeout(() => { floats.value = floats.value.filter(f => f.id !== float.id); }, FLOAT_MS);
};

// Клики уходят на сервер пачкой раз в секунду; лишние сверх его лимита он просто не засчитает
const flush = () => {
    if (!pendingClicks.value) return;
    const clicks = Math.min(pendingClicks.value, MAX_BATCH);
    pendingClicks.value = 0;
    sentClicks.value += clicks;
    const mineId = props.mine.id;
    enqueue(() => MiningApiService.dig(mineId, clicks))
        .then(result => emit('changed', result))
        .catch(error => {
            message.value = { text: errorText(error), error: true };
            emit('stale');
        })
        // Ответ пришёл — в шахте и кошельке уже учтены эти клики
        .finally(() => { sentClicks.value = Math.max(0, sentClicks.value - clicks); });
};

/* ===== Склад дворфа ===== */
const stored = computed(() => storedNow(props.mine, props.serverNow));
const collectable = computed(() => Math.floor(stored.value));
const isFull = computed(() => props.mine.heroIds.length > 0 && stored.value >= props.mine.capacity);
const dwarfLocked = computed(() => props.mine.level < props.dwarfUnlockLevel);

/* ===== Действия ===== */
async function act<T extends MiningActionResult>(key: string, request: () => Promise<T>, success: (result: T) => string) {
    if (busy.value) return;
    flush();
    busy.value = key;
    message.value = null;
    try {
        const result = await enqueue(request);
        emit('changed', result);
        message.value = { text: success(result), error: false };
    } catch (error) {
        message.value = { text: errorText(error), error: true };
        emit('stale');
    } finally {
        busy.value = null;
    }
}

const upgrade = (info: MineUpgradeInfo) => act(
    info.upgrade,
    () => MiningApiService.upgrade(props.mine.id, info.upgrade),
    result => {
        soundService.play('building_upgrade');
        return t('mining.upgrades.upgraded', {
            name: t(`mining.upgrades.names.${info.upgrade}`),
            level: result.mine.upgrades.find(u => u.upgrade === info.upgrade)?.level ?? info.level + 1,
        });
    },
);

const assign = async (hero: HeroInfo) => {
    await act('dwarf', () => MiningApiService.assignDwarf(props.mine.id, hero.id), () => {
        soundService.play('dwarf_assign');
        return t('mining.dwarf.assigned', { name: hero.name });
    });
    loadHeroes();
};

const remove = async (heroId: string) => {
    await act('dwarf', () => MiningApiService.removeDwarf(props.mine.id, heroId), () => {
        soundService.play('dwarf_recall');
        return t('mining.dwarf.removed');
    });
    loadHeroes();
};

const collect = () => act(
    'collect',
    () => MiningApiService.collect(props.mine.id),
    result => {
        soundService.play('collect');
        emitTutorialEvent('mine:collected');
        return t('mining.dwarf.collected', { amount: format(result.collected) });
    },
);

// Стартовое обучение: дворф копал секунды, но первый сбор сервер добивает до суммы на улучшение героя —
// на этом шаге «Собрать» доступна и без накопленного
const tutorial = useTutorial();
const tutorialCollect = computed(() => tutorial.currentStep.value?.id === 'mineCollect');

/* ===== Улучшения ===== */
const upgradeText = (info: MineUpgradeInfo) => {
    if (info.upgrade === 'Level') {
        // Уровень шахты открывает места для дворфов — пишем, сколько открыто и когда следующее
        const slots = t('mining.dwarf.slots', { count: props.mine.dwarfSlots, max: props.mine.maxDwarves });
        const next = props.mine.nextSlotLevel !== null ? ' ' + t('mining.dwarf.nextSlot', { level: props.mine.nextSlotLevel }) : '';
        return `${t('mining.upgrades.effects.Level')} ${slots}${next}`;
    }
    const value = format(info.value);
    const next = info.next !== null ? ` → ${format(info.next)}` : '';
    return t(`mining.upgrades.effects.${info.upgrade}`, { value: `${value}${next}` });
};

const upgradeBlocked = (info: MineUpgradeInfo) => {
    if (info.cost) return null;
    // Уровень шахты упёрся в максимум — и остальным расти некуда
    return info.upgrade === 'Level' || props.mine.level >= props.mine.maxLevel
        ? t('mining.upgrades.maxed')
        : t('mining.upgrades.needLevel');
};

const UPGRADE_ICONS: Record<MineUpgrade, Component> = { Level: IconPickaxe, Speed: IconHourglass, Yield: IconMinecart, Storage: IconCrate };

/* ===== Открытие и закрытие ===== */
watch(open, isOpen => {
    window.clearInterval(flushTimer);
    if (!isOpen) {
        flush();
        return;
    }
    message.value = null;
    floats.value = [];
    picking.value = false;
    loadHeroes();
    flushTimer = window.setInterval(flush, FLUSH_MS);
}, { immediate: true });

onBeforeUnmount(() => {
    window.clearInterval(flushTimer);
    flush();
});
</script>

<template>
    <ModalComponent
        v-model="open"
        tutorial-anchor="mine.detail"
        :header-message="name"
        width="min(1100px, calc(calc(94 * var(--vw)) - 40px))"
        height="min(880px, calc(94 * var(--vh)))"
    >
        <div class="mine" :style="{ '--mine-color': color }">
            <!-- ===== Жила и дворф ===== -->
            <section v-drag-scroll="{ fade: false }" class="mine-left">
                <div class="mine-heading">
                    <span class="mine-level">{{ t('mining.levelOf', { level: mine.level, max: mine.maxLevel }) }}</span>
                    <span class="mine-per-click">{{ t('mining.dig.perClick', { amount: formatClick(mine.perClick) }) }}</span>
                </div>

                <button type="button" class="mine-ore" data-sound="none" @click="dig">
                    <span ref="oreArt" class="mine-ore-art">
                        <img v-if="ore" :src="ore" class="mine-ore-image" alt="" draggable="false" />
                        <!-- Кристалл наливается цветом по мере добычи: заливка — доля следующего камня -->
                        <span v-else class="mine-ore-glyph"><MineResourceIcon :type="mine.type" :progress="fractionalClick ? veinProgress : 1" /></span>
                    </span>
                    <span
                        v-for="float in floats"
                        :key="float.id"
                        class="mine-float"
                        :style="{ left: `${float.x}px`, top: `${float.y}px` }"
                    >+{{ formatClick(float.amount) }}</span>
                </button>
                <div class="mine-hint">{{ t('mining.dig.hint') }}</div>

                <!-- Сила кирки — общий на все шахты запас кликов; доля жилы — сколько набрано до следующей штуки -->
                <div class="mine-meters">
                    <div class="mine-meter" :class="{ 'mine-meter-tired': tired }" v-tooltip="t('mining.dig.energyHint', { max: digEnergyMax, perHour: digEnergyPerHour })">
                        <span class="mine-meter-label"><IconPickaxe /> {{ t('mining.dig.energy', { energy: energyLeft, max: digEnergyMax }) }}</span>
                        <div class="mine-meter-bar"><div class="mine-meter-fill mine-meter-fill-energy" :style="{ width: `${(energy / digEnergyMax) * 100}%` }"></div></div>
                    </div>
                    <div v-if="fractionalClick" class="mine-meter" v-tooltip="t('mining.dig.veinHint')">
                        <span class="mine-meter-label">{{ t('mining.dig.vein', { percent: Math.floor(veinProgress * 100) }) }}</span>
                        <div class="mine-meter-bar"><div class="mine-meter-fill" :style="{ width: `${veinProgress * 100}%` }"></div></div>
                    </div>
                </div>

                <div class="mine-dwarf">
                    <h4 class="mine-subtitle">{{ t('mining.dwarf.title') }}</h4>

                    <div v-if="dwarfLocked" class="mine-hint">{{ t('mining.dwarf.locked', { level: dwarfUnlockLevel }) }}</div>
                    <template v-else>
                        <div class="mine-hint">{{ t('mining.dwarf.hint') }}</div>

                        <div v-if="mine.heroIds.length || collectable > 0" class="mine-storage">
                            <div class="mine-storage-text">
                                <span>{{ t('mining.dwarf.storage', { stored: format(collectable), capacity: format(mine.capacity) }) }}</span>
                                <span v-if="mine.heroIds.length" class="mine-storage-rate">{{ t('mining.dwarf.rate', { rate: format(mine.ratePerHour) }) }}</span>
                            </div>
                            <div class="mine-bar" :class="{ 'mine-bar-full': isFull }">
                                <div class="mine-bar-fill" :style="{ width: `${Math.min(100, (stored / mine.capacity) * 100)}%` }"></div>
                            </div>
                            <GemButton v-tutorial="'mine.collect'" :color="'yellow'" :disabled="!!busy || (collectable < 1 && !tutorialCollect)" @click="collect">
                                {{ isFull ? t('mining.dwarf.full') + ' ' : '' }}{{ t('mining.dwarf.collect') }}
                            </GemButton>
                        </div>

                        <!-- Места шахты: дворф с кнопкой «Отозвать» под карточкой, свободное место или закрытое до уровня -->
                        <div class="mine-places">
                            <div v-for="place in places" :key="place.key" class="mine-place">
                                <template v-if="place.heroId">
                                    <HeroCard v-if="place.hero" v-tutorial="'mine.dwarf'" :hero="place.hero" />
                                    <div v-else class="mine-place-empty">…</div>
                                    <GemButton class="mine-place-recall" :color="'red'" :disabled="!!busy" @click="remove(place.heroId)">
                                        {{ t('mining.dwarf.remove') }}
                                    </GemButton>
                                </template>
                                <button
                                    v-else-if="place.open"
                                    v-tutorial="place.key === firstFreeKey ? 'mine.place.free' : null"
                                    type="button"
                                    class="mine-place-empty mine-place-free"
                                    :class="{ 'mine-place-free-active': picking }"
                                    @click="picking = !picking"
                                >
                                    <span class="mine-place-plus">+</span>
                                    {{ t('mining.dwarf.place') }}
                                </button>
                                <div v-else class="mine-place-empty mine-place-locked" v-tooltip="t('mining.dwarf.placeLocked')">
                                    <IconLock size="22px" />
                                </div>
                            </div>
                        </div>

                    </template>
                </div>
            </section>

            <!-- ===== Выбор дворфа: выезжает справа на место улучшений ===== -->
            <Transition name="mine-picker" mode="out-in">
            <section v-if="picking && hasFreePlace" key="picker" v-drag-scroll="{ fade: false }" class="mine-right mine-picker">
                <div class="mine-picker-head">
                    <h4 class="mine-subtitle">{{ t('mining.dwarf.pickTitle') }}</h4>
                    <GemButton class="mine-picker-close" :color="'red'" :aria-label="t('common.close')" v-tooltip="t('common.close')" @click="picking = false">✕</GemButton>
                </div>
                <div class="mine-hint">{{ t('mining.dwarf.choose') }}</div>
                <HeroFilters v-model:element="elementFilter" v-model:rank="rankFilter" :heroes="freeHeroes" />
                <div class="mine-candidates">
                    <HeroCard
                        v-for="(hero, heroIndex) in candidates"
                        :key="hero.id"
                        v-pause-offscreen
                        v-tutorial="heroIndex === 0 ? 'mine.candidate.first' : null"
                        :hero="hero"
                        selectable
                        :disabled="!!busy"
                        @click="assign(hero)"
                    />
                    <div v-if="!candidates.length" class="mine-hint">{{ freeHeroes.length ? t('heroFilters.nothing') : t('mining.dwarf.noHeroes') }}</div>
                </div>
            </section>

            <!-- ===== Улучшения ===== -->
            <section v-else key="upgrades" v-drag-scroll="{ fade: false }" class="mine-right">
                <h4 class="mine-subtitle">{{ t('mining.upgrades.title') }}</h4>
                <div v-for="info in mine.upgrades" :key="info.upgrade" class="mine-upgrade">
                    <span class="mine-upgrade-icon"><component :is="UPGRADE_ICONS[info.upgrade]" /></span>
                    <div class="mine-upgrade-body">
                        <div class="mine-upgrade-title">
                            <span>{{ t(`mining.upgrades.names.${info.upgrade}`) }}</span>
                            <span class="mine-upgrade-level">{{ info.level }} / {{ info.maxLevel }}</span>
                        </div>
                        <div class="mine-upgrade-effect">{{ upgradeText(info) }}</div>
                        <div class="mine-upgrade-action">
                            <MineCostView v-if="info.cost" :cost="info.cost" :wallet="wallet" />
                            <span v-else class="mine-upgrade-blocked">{{ upgradeBlocked(info) }}</span>
                            <GemButton
                                v-if="info.cost"
                                v-tutorial="`mine.upgrade.${info.upgrade}`"
                                :color="'green'"
                                :disabled="!!busy || !canAfford(wallet, info.cost)"
                                @click="upgrade(info)"
                            >{{ t('mining.upgrades.upgrade') }}</GemButton>
                        </div>
                    </div>
                </div>
            </section>
            </Transition>
        </div>

        <template #modalFooter>
            <div class="mine-footer">
                <span class="mine-message" :class="{ 'mine-message-error': message?.error }">{{ message?.text ?? '' }}</span>
            </div>
        </template>
    </ModalComponent>
</template>

<style scoped>
.mine {
    --mine-color: #cbd5e1;
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(300px, 1fr);
    gap: 14px;
    font-family: 'Arial', sans-serif;
}

.mine-left,
.mine-right {
    min-height: 0;
    display: flex;
    flex-direction: column;
    row-gap: 8px;
    padding: 12px 14px;
    overflow-y: auto;
    border-radius: 12px;
    background: rgba(15, 23, 32, 0.8);
    border: 2px solid rgba(157, 173, 175, 0.7);
    box-shadow: 0 4px 10px rgba(0, 0, 0, 0.5);
}

.mine-heading {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
}

.mine-level {
    color: #fde68a;
    font-size: 15px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.mine-per-click {
    color: var(--mine-color);
    font-size: 14px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.mine-subtitle {
    margin: 4px 0 0;
    color: #f8fafc;
    font-size: 14px;
    text-transform: uppercase;
    letter-spacing: 1px;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

/* Полоски под жилой: сила кирки и доля до следующей штуки */
.mine-meters {
    display: flex;
    flex-direction: column;
    row-gap: 6px;
    margin-bottom: 8px;
}

.mine-meter {
    display: flex;
    align-items: center;
    column-gap: 10px;
    font-family: 'Arial', sans-serif;
}

.mine-meter-label {
    flex: 0 0 auto;
    min-width: 150px;
    display: inline-flex;
    align-items: center;
    column-gap: 6px;
    color: #e2e8f0;
    font-size: 12px;
    font-weight: bold;
    font-variant-numeric: tabular-nums;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.mine-meter-bar {
    flex: 1;
    height: 10px;
    overflow: hidden;
    border-radius: 5px;
    background: rgba(0, 0, 0, 0.55);
    box-shadow: inset 0 0 3px #000, 0 0 0 1px rgba(157, 173, 175, 0.45);
}

.mine-meter-fill {
    height: 100%;
    background: linear-gradient(to bottom, color-mix(in srgb, var(--mine-color) 70%, white), var(--mine-color));
    transition: width 0.25s ease;
}

.mine-meter-fill-energy {
    background: linear-gradient(to bottom, #fde68a, #f59e0b);
}

/* Кирка устала — полоска и подпись краснеют */
.mine-meter-tired .mine-meter-label {
    color: #fca5a5;
}

.mine-meter-tired .mine-meter-fill-energy {
    background: linear-gradient(to bottom, #fca5a5, #b91c1c);
}

.mine-hint {
    color: #cbd5e1;
    font-size: 13px;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.6);
}

/* ===== Жила ===== */
.mine-ore {
    position: relative;
    flex-shrink: 0;
    height: 220px;
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 0;
    overflow: hidden;
    border-radius: 12px;
    border: 2px solid #333;
    background: radial-gradient(circle at 50% 60%, color-mix(in srgb, var(--mine-color) 30%, transparent) 0%, rgba(0, 0, 0, 0.6) 65%), #1b1210;
    box-shadow: 0 0 0 3px rgb(157, 173, 175), inset 0 0 40px rgba(0, 0, 0, 0.85);
    cursor: pointer;
    user-select: none;
}

.mine-ore:hover .mine-ore-art {
    filter: brightness(1.15);
}

.mine-ore-art {
    display: flex;
    transition: filter 0.15s ease;
}

.mine-ore-image {
    max-height: 190px;
    max-width: 100%;
    object-fit: contain;
    pointer-events: none;
}

.mine-ore-glyph {
    color: var(--mine-color);
    font-size: 120px;
    line-height: 1;
    filter: drop-shadow(0 0 16px var(--mine-color)) drop-shadow(0 4px 4px #000);
}

.mine-float {
    position: absolute;
    z-index: 1;
    color: var(--mine-color);
    font-size: 22px;
    font-weight: 900;
    white-space: nowrap;
    text-shadow: 0 0 6px rgba(0, 0, 0, 0.9), 0 2px 2px #000;
    pointer-events: none;
    transform: translate(-50%, -50%);
    animation: mine-float 0.9s ease-out forwards;
}

@keyframes mine-float {
    0% { opacity: 0; transform: translate(-50%, -30%) scale(0.7); }
    20% { opacity: 1; transform: translate(-50%, -70%) scale(1.15); }
    100% { opacity: 0; transform: translate(-50%, -260%) scale(1); }
}

/* ===== Дворф и склад ===== */
.mine-dwarf {
    display: flex;
    flex-direction: column;
    row-gap: 8px;
}

.mine-storage {
    display: flex;
    flex-direction: column;
    row-gap: 6px;
}

.mine-storage-text {
    display: flex;
    justify-content: space-between;
    color: #e2e8f0;
    font-size: 13px;
    font-weight: bold;
}

.mine-storage-rate {
    color: var(--mine-color);
}

.mine-bar {
    height: 12px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.6);
    box-shadow: inset 0 0 3px #000;
    overflow: hidden;
}

.mine-bar-fill {
    height: 100%;
    background: linear-gradient(to bottom, color-mix(in srgb, var(--mine-color) 60%, white), var(--mine-color));
    transition: width 0.9s linear;
}

.mine-bar-full {
    box-shadow: inset 0 0 3px #000, 0 0 10px 1px var(--green-gem-color);
}

/* Места дворфов в ряд (на узком окне — в два); сверху место под звёзды ранга карточки */
.mine-places {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    padding-top: 10px;
}

/* Карточка дворфа, под ней — «Отозвать» */
.mine-place {
    display: flex;
    flex-direction: column;
    align-items: center;
    row-gap: 8px;
}

.mine-place-recall :deep(.gem-text) {
    font-size: 13px;
}

/* Пустое место — пунктирная рамка размером с карточку дворфа */
.mine-place-empty {
    box-sizing: border-box;
    width: 136px;
    min-height: 196px;
    display: flex;
    justify-content: center;
    align-items: center;
    border: 2px dashed rgba(157, 173, 175, 0.5);
    border-radius: 16px;
    background: rgba(0, 0, 0, 0.3);
    color: rgba(203, 213, 225, 0.6);
    font-size: 13px;
    text-transform: uppercase;
}

/* Закрытое место — откроется с уровнем шахты */
.mine-place-locked {
    border-style: solid;
    border-color: rgba(157, 173, 175, 0.25);
    background: rgba(0, 0, 0, 0.5);
    cursor: help;
}

.mine-candidates {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-content: flex-start;
    gap: 10px;
    /* Сверху место под звёзды ранга и кайму карточки */
    padding: 10px 4px 4px;
}

/* Свободное место — кнопка: открывает справа панель выбора дворфа */
.mine-place-free {
    flex-direction: column;
    row-gap: 6px;
    font: inherit;
    font-size: 13px;
    color: rgba(203, 213, 225, 0.75);
    text-transform: uppercase;
    cursor: pointer;
    transition: border-color 0.2s ease, background-color 0.2s ease, color 0.2s ease;
}

.mine-place-free:hover,
.mine-place-free-active {
    border-color: color-mix(in srgb, var(--mine-color) 80%, transparent);
    background-color: color-mix(in srgb, var(--mine-color) 12%, rgba(0, 0, 0, 0.3));
    color: #f8fafc;
}

.mine-place-free-active {
    border-style: solid;
    box-shadow: 0 0 14px color-mix(in srgb, var(--mine-color) 45%, transparent);
}

.mine-place-plus {
    font-size: 40px;
    font-weight: 300;
    line-height: 1;
}

.mine-picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    column-gap: 10px;
}

.mine-picker-head .mine-subtitle {
    margin: 0;
}

.mine-picker-close :deep(.gem-text) {
    font-size: 14px;
}

/* Панель выбора выезжает справа, улучшения возвращаются без анимации (как панель героя в алтаре) */
.mine-picker-enter-active {
    transition: transform 0.3s cubic-bezier(0.34, 1.3, 0.64, 1), opacity 0.25s ease;
}

.mine-picker-leave-active {
    display: none;
}

.mine-picker-enter-from {
    opacity: 0;
    transform: translateX(40px);
}

/* ===== Улучшения ===== */
.mine-upgrade {
    display: flex;
    column-gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid rgba(157, 173, 175, 0.2);
}

.mine-upgrade-icon {
    flex-shrink: 0;
    width: 42px;
    height: 42px;
    display: flex;
    justify-content: center;
    align-items: center;
    border-radius: 10px;
    background: rgba(0, 0, 0, 0.45);
    box-shadow: inset 0 0 6px #000, 0 0 0 1px rgba(157, 173, 175, 0.5);
    font-size: 22px;
}

.mine-upgrade-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    row-gap: 4px;
}

.mine-upgrade-title {
    display: flex;
    justify-content: space-between;
    color: #f8fafc;
    font-size: 15px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.mine-upgrade-level {
    color: #fde68a;
    font-variant-numeric: tabular-nums;
}

.mine-upgrade-effect {
    color: #cbd5e1;
    font-size: 13px;
}

.mine-upgrade-action {
    display: flex;
    justify-content: space-between;
    align-items: center;
    column-gap: 10px;
    font-size: 14px;
}

.mine-upgrade-blocked {
    color: rgba(203, 213, 225, 0.6);
    font-size: 13px;
    font-weight: bold;
}

/* ===== Футер ===== */
.mine-footer {
    flex: 1;
    display: flex;
    align-items: center;
}

.mine-message {
    flex: 1;
    text-align: left;
    color: #fff;
    font-family: 'Arial', sans-serif;
    font-size: 14px;
    font-weight: bold;
    text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.8);
}

.mine-message-error {
    color: #ffb4b4;
}
</style>
