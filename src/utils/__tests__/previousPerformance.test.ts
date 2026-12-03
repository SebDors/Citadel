import {
  formatSetPerf,
  getPreviousSetPerformance,
  enrichSetsWithPrevious,
  enrichSessionWithPreviousPerformances,
} from '../previousPerformance';
import { SetType, WorkoutSession, WorkoutSet } from '../../types';

function makeSet(overrides: Partial<WorkoutSet> & { setNumber: number }): WorkoutSet {
  return {
    id: `s_${overrides.setNumber}_${overrides.type || 'normal'}`,
    type: 'normal',
    completed: true,
    weightKg: 80,
    reps: 10,
    ...overrides,
  };
}

function makeSession(
  id: string,
  startTime: string,
  sets: WorkoutSet[],
  options?: {
    exerciseId?: string;
    exerciseName?: string;
    isException?: boolean;
    status?: 'in_progress' | 'completed';
    endTime?: string;
  }
): WorkoutSession {
  const exerciseId = options?.exerciseId ?? 'bench_press';
  const exerciseName = options?.exerciseName ?? 'Développé Couché';
  return {
    id,
    title: 'Séance Test',
    startTime,
    endTime: options?.endTime ?? startTime,
    durationSeconds: 3600,
    totalVolumeKg: 0,
    completedSetsCount: sets.filter((s) => s.completed).length,
    totalSetsCount: sets.length,
    status: options?.status ?? 'completed',
    isException: options?.isException,
    exercises: [],
    blocks: [
      {
        id: `blk_${id}`,
        type: 'single',
        exercise: {
          id: `ex_${id}`,
          exerciseId,
          exerciseName,
          primaryMuscle: 'Pectoraux',
          targetMuscles: ['Pectoraux'],
          restSeconds: 90,
          sets,
        },
      },
    ],
  };
}

describe('previousPerformance', () => {
  describe('formatSetPerf', () => {
    it('formate les charges classiques, poids de corps et reps seules', () => {
      expect(formatSetPerf(makeSet({ setNumber: 1, weightKg: 80, reps: 8 }))).toBe('80kg × 8');
      expect(formatSetPerf(makeSet({ setNumber: 1, weightKg: 20, reps: undefined }))).toBe('20kg');
      expect(formatSetPerf(makeSet({ setNumber: 1, weightKg: undefined, reps: 12 }))).toBe('12 reps');
      expect(formatSetPerf(makeSet({ setNumber: 1, isBodyweight: true, weightKg: 0, reps: 10 }))).toBe('PDC × 10');
      expect(formatSetPerf(makeSet({ setNumber: 1, isBodyweight: true, weightKg: 10, reps: 8 }))).toBe('+10kg × 8');
      expect(formatSetPerf(makeSet({ setNumber: 1, isBodyweight: true, weightKg: -15, reps: 12 }))).toBe('-15kg × 12');
    });
  });

  describe('correspondance exacte par type de série', () => {
    const historySession = makeSession('hist_1', '2026-11-20T10:00:00.000Z', [
      makeSet({ setNumber: 1, type: 'warmup', weightKg: 40, reps: 12 }),
      makeSet({ setNumber: 2, type: 'normal', weightKg: 80, reps: 10 }),
      makeSet({ setNumber: 3, type: 'normal', weightKg: 82.5, reps: 8 }),
      makeSet({ setNumber: 4, type: 'drop', weightKg: 60, reps: 12 }),
      makeSet({ setNumber: 5, type: 'failure', weightKg: 75, reps: 7 }),
      makeSet({ setNumber: 6, type: 'amrap', weightKg: 70, reps: 15 }),
    ]);

    it('apparie chaque série au même rang au sein de son propre SetType', () => {
      const todaySets: WorkoutSet[] = [
        makeSet({ setNumber: 1, type: 'warmup', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 2, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 3, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 4, type: 'drop', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 5, type: 'failure', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 6, type: 'amrap', completed: false, weightKg: undefined, reps: undefined }),
      ];

      const enriched = enrichSetsWithPrevious(todaySets, [historySession], 'bench_press', 'Développé Couché', 'curr');
      expect(enriched.map((s) => s.previous)).toEqual([
        '40kg × 12',
        '80kg × 10',
        '82.5kg × 8',
        '60kg × 12',
        '75kg × 7',
        '70kg × 15',
      ]);
    });

    it('recalcule le previous quand on passe la 1ère série de normal à warmup', () => {
      const historyOnlyNormalsAndWarmup = makeSession('hist_w', '2026-11-20T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'warmup', weightKg: 40, reps: 10 }),
        makeSet({ setNumber: 2, type: 'normal', weightKg: 80, reps: 10 }),
        makeSet({ setNumber: 3, type: 'normal', weightKg: 80, reps: 9 }),
        makeSet({ setNumber: 4, type: 'normal', weightKg: 80, reps: 8 }),
      ]);

      const initialSets: WorkoutSet[] = [
        makeSet({ setNumber: 1, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 2, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 3, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
      ];

      const beforeSwitch = enrichSetsWithPrevious(initialSets, [historyOnlyNormalsAndWarmup], 'bench_press', 'Développé Couché');
      expect(beforeSwitch.map((s) => s.previous)).toEqual(['80kg × 10', '80kg × 9', '80kg × 8']);

      // Passage de la série 1 en échauffement (W)
      const afterSwitchInput = beforeSwitch.map((s, idx) =>
        idx === 0 ? { ...s, type: 'warmup' as SetType } : s
      );
      const afterSwitch = enrichSetsWithPrevious(afterSwitchInput, [historyOnlyNormalsAndWarmup], 'bench_press', 'Développé Couché');
      expect(afterSwitch.map((s) => s.previous)).toEqual(['40kg × 10', '80kg × 10', '80kg × 9']);
    });

    it('préserve le rang des séries de travail quand on insère des échauffements au début (prependWarmupSets)', () => {
      const historyWithTwoWarmups = makeSession('hist_wu', '2026-11-20T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'warmup', weightKg: 30, reps: 10 }),
        makeSet({ setNumber: 2, type: 'warmup', weightKg: 50, reps: 5 }),
        makeSet({ setNumber: 3, type: 'normal', weightKg: 90, reps: 8 }),
        makeSet({ setNumber: 4, type: 'normal', weightKg: 90, reps: 7 }),
      ]);

      const combinedSets: WorkoutSet[] = [
        makeSet({ setNumber: 1, type: 'warmup', weightKg: 35, reps: 10, completed: false }),
        makeSet({ setNumber: 2, type: 'warmup', weightKg: 55, reps: 5, completed: false }),
        makeSet({ setNumber: 3, type: 'warmup', weightKg: 70, reps: 3, completed: false }),
        makeSet({ setNumber: 4, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
        makeSet({ setNumber: 5, type: 'normal', completed: false, weightKg: undefined, reps: undefined }),
      ];

      const enriched = enrichSetsWithPrevious(combinedSets, [historyWithTwoWarmups], 'bench_press');
      expect(enriched.map((s) => s.previous)).toEqual([
        '30kg × 10',
        '50kg × 5',
        undefined,
        '90kg × 8',
        '90kg × 7',
      ]);
    });
  });

  describe('rang strict et dernière séance uniquement', () => {
    it('retourne undefined (et efface un previous périmé) si le rang dépasse ou si le type était absent', () => {
      const hist = makeSession('h1', '2026-11-20T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'normal', weightKg: 100, reps: 5 }),
        makeSet({ setNumber: 2, type: 'normal', weightKg: 100, reps: 5 }),
      ]);

      const sets: WorkoutSet[] = [
        makeSet({ setNumber: 1, type: 'warmup', previous: '100kg × 5', completed: false }),
        makeSet({ setNumber: 2, type: 'normal', completed: false }),
        makeSet({ setNumber: 3, type: 'normal', completed: false }),
        makeSet({ setNumber: 4, type: 'normal', previous: '100kg × 5', completed: false }),
        makeSet({ setNumber: 5, type: 'failure', previous: '100kg × 5', completed: false }),
      ];

      const enriched = enrichSetsWithPrevious(sets, [hist], 'bench_press');
      expect(enriched.map((s) => s.previous)).toEqual([
        undefined,
        '100kg × 5',
        '100kg × 5',
        undefined,
        undefined,
      ]);
    });

    it('ne remonte pas à une séance plus ancienne si un type manquait sur la toute dernière séance', () => {
      const olderSessionWithWarmup = makeSession('old', '2026-11-13T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'warmup', weightKg: 40, reps: 10 }),
        makeSet({ setNumber: 2, type: 'normal', weightKg: 75, reps: 10 }),
      ]);
      const latestSessionNoWarmup = makeSession('latest', '2026-11-20T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'normal', weightKg: 80, reps: 10 }),
      ]);

      const todaySets: WorkoutSet[] = [
        makeSet({ setNumber: 1, type: 'warmup', completed: false }),
        makeSet({ setNumber: 2, type: 'normal', completed: false }),
      ];

      const enriched = enrichSetsWithPrevious(
        todaySets,
        [olderSessionWithWarmup, latestSessionNoWarmup],
        'bench_press'
      );
      expect(enriched[0].previous).toBeUndefined();
      expect(enriched[1].previous).toBe('80kg × 10');
    });

    it('ignore les séances exceptionnelles, la séance en cours et les séries non complétées, et traite un type manquant comme normal', () => {
      const exceptionSess = makeSession(
        'exc',
        '2026-11-22T10:00:00.000Z',
        [makeSet({ setNumber: 1, type: 'normal', weightKg: 999, reps: 1 })],
        { isException: true }
      );
      const currentSess = makeSession(
        'curr',
        '2026-11-23T10:00:00.000Z',
        [makeSet({ setNumber: 1, type: 'normal', weightKg: 888, reps: 1 })]
      );
      const validSess = makeSession('valid', '2026-11-18T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'normal', weightKg: 50, reps: 10, completed: false }),
        makeSet({ setNumber: 2, type: undefined as unknown as SetType, weightKg: 70, reps: 8, completed: true }),
      ]);

      expect(
        getPreviousSetPerformance(
          [exceptionSess, currentSess, validSess],
          'bench_press',
          'Développé Couché',
          1,
          'curr',
          'normal'
        )
      ).toBe('70kg × 8');
    });

    it('recalcule les séries déjà validées sans altérer leurs poids, reps, RIR ni completed', () => {
      const hist = makeSession('h1', '2026-11-20T10:00:00.000Z', [
        makeSet({ setNumber: 1, type: 'warmup', weightKg: 40, reps: 10 }),
        makeSet({ setNumber: 2, type: 'normal', weightKg: 85, reps: 8 }),
      ]);

      const activeSession = makeSession(
        'curr',
        '2026-11-23T10:00:00.000Z',
        [
          makeSet({ setNumber: 1, type: 'warmup', weightKg: 45, reps: 10, rir: 3, completed: true, previous: 'old' }),
          makeSet({ setNumber: 2, type: 'normal', weightKg: 90, reps: 8, rir: 1, completed: true }),
        ],
        { status: 'in_progress', endTime: undefined }
      );

      const enriched = enrichSessionWithPreviousPerformances(activeSession, [hist]);
      const resultSets = enriched.blocks![0].type === 'single' ? enriched.blocks![0].exercise.sets : [];

      expect(resultSets[0]).toMatchObject({
        weightKg: 45,
        reps: 10,
        rir: 3,
        completed: true,
        previous: '40kg × 10',
      });
      expect(resultSets[1]).toMatchObject({
        weightKg: 90,
        reps: 8,
        rir: 1,
        completed: true,
        previous: '85kg × 8',
      });
    });
  });
});
