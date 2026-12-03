import { SetType, WorkoutSession, WorkoutSet } from '../types';
import { formatWeight } from './numberUtils';
import { normalizeString } from './stringUtils';

/**
 * Formate une série complétée pour l'affichage dans la colonne "Previous"
 * (format attendu par le parseur du pavé numérique et l'échauffement).
 */
export function formatSetPerf(set: WorkoutSet): string {
  if (set.isBodyweight) {
    const weightPrefix =
      set.weightKg && set.weightKg > 0
        ? `+${formatWeight(set.weightKg)}kg`
        : set.weightKg && set.weightKg < 0
        ? `-${formatWeight(Math.abs(set.weightKg))}kg`
        : 'PDC';
    if (set.reps !== undefined && set.reps > 0) {
      return `${weightPrefix} × ${set.reps}`;
    }
    return weightPrefix;
  }
  if (set.weightKg !== undefined && set.weightKg > 0 && set.reps !== undefined && set.reps > 0) {
    return `${set.weightKg}kg × ${set.reps}`;
  }
  if (set.weightKg !== undefined && set.weightKg > 0) {
    return `${set.weightKg}kg`;
  }
  if (set.reps !== undefined && set.reps > 0) {
    return `${set.reps} reps`;
  }
  return '-';
}

function isSameExercise(
  targetExerciseId: string | undefined,
  targetName: string,
  exId?: string,
  exName?: string
): boolean {
  if (targetExerciseId && exId) {
    return exId === targetExerciseId;
  }
  return Boolean(targetName && exName && normalizeString(exName) === targetName);
}

function filterCompletedSets(sets?: WorkoutSet[]): WorkoutSet[] {
  if (!Array.isArray(sets)) return [];
  return sets.filter(
    (s) => s.completed && (s.weightKg !== undefined || s.reps !== undefined)
  );
}

/**
 * Retourne les séries complétées de la toute dernière séance valide (non exceptionnelle)
 * contenant l'exercice ciblé, sans remonter plus loin dans l'historique.
 */
export function getLatestExerciseCompletedSets(
  history: WorkoutSession[],
  exerciseId?: string,
  exerciseName?: string,
  currentSessionId?: string
): WorkoutSet[] {
  if (!history || history.length === 0 || (!exerciseId && !exerciseName)) {
    return [];
  }

  const targetExerciseId = exerciseId?.trim();
  const targetName = exerciseName ? normalizeString(exerciseName) : '';
  if (!targetExerciseId && !targetName) return [];

  const validSessions = history
    .filter((session) => {
      if (!session) return false;
      if (currentSessionId && session.id === currentSessionId) return false;
      if (session.isException) return false;
      return session.status === 'completed' || Boolean(session.endTime);
    })
    .sort((a, b) => {
      const timeA = a.startTime ? new Date(a.startTime).getTime() : 0;
      const timeB = b.startTime ? new Date(b.startTime).getTime() : 0;
      return timeB - timeA;
    });

  for (const session of validSessions) {
    for (const block of session.blocks || []) {
      if (block.type === 'single') {
        const ex = block.exercise;
        if (!ex) continue;
        if (isSameExercise(targetExerciseId, targetName, ex.exerciseId, ex.exerciseName)) {
          const completedSets = filterCompletedSets(ex.sets);
          if (completedSets.length > 0) return completedSets;
        }
      } else if (block.type === 'circuit') {
        for (const item of block.exercises || []) {
          const exItem = item as { exerciseId?: string; exerciseName?: string; sets?: WorkoutSet[] };
          if (isSameExercise(targetExerciseId, targetName, exItem.exerciseId, exItem.exerciseName)) {
            const completedSets = filterCompletedSets(exItem.sets);
            if (completedSets.length > 0) return completedSets;
          }
        }
      }
    }

    for (const ex of session.exercises || []) {
      if (!ex) continue;
      if (isSameExercise(targetExerciseId, targetName, ex.exerciseId, ex.exerciseName)) {
        const completedSets = filterCompletedSets(ex.sets);
        if (completedSets.length > 0) return completedSets;
      }
    }
  }

  return [];
}

/**
 * Retourne la performance précédente pour la N-ième série d'un type donné (`setType`, 1-indexed)
 * dans la dernière séance valide de l'exercice. Retourne `undefined` si ce rang n'existe pas.
 */
export function getPreviousSetPerformance(
  history: WorkoutSession[],
  exerciseId?: string,
  exerciseName?: string,
  setTypeIndex: number = 1,
  currentSessionId?: string,
  setType: SetType = 'normal'
): string | undefined {
  if (setTypeIndex < 1) return undefined;

  const latestSets = getLatestExerciseCompletedSets(
    history,
    exerciseId,
    exerciseName,
    currentSessionId
  );
  if (latestSets.length === 0) return undefined;

  const matchingTypeSets = latestSets.filter((s) => (s.type || 'normal') === setType);
  const targetSet = matchingTypeSets[setTypeIndex - 1];
  return targetSet ? formatSetPerf(targetSet) : undefined;
}

/**
 * Recalcule le champ `previous` de toutes les séries d'un exercice selon leur rang respectif
 * au sein de chaque `SetType`, sans modifier les poids/reps/RIR saisis ni `completed`.
 */
export function enrichSetsWithPrevious(
  sets: WorkoutSet[],
  history: WorkoutSession[],
  exerciseId?: string,
  exerciseName?: string,
  currentSessionId?: string
): WorkoutSet[] {
  const latestSets = getLatestExerciseCompletedSets(
    history,
    exerciseId,
    exerciseName,
    currentSessionId
  );

  const histByType = new Map<SetType, WorkoutSet[]>();
  for (const hs of latestSets) {
    const t: SetType = hs.type || 'normal';
    const list = histByType.get(t);
    if (list) {
      list.push(hs);
    } else {
      histByType.set(t, [hs]);
    }
  }

  const seenCountByType: Partial<Record<SetType, number>> = {};

  return sets.map((s) => {
    const t: SetType = s.type || 'normal';
    const rankIdx = seenCountByType[t] ?? 0;
    seenCountByType[t] = rankIdx + 1;

    const histMatch = histByType.get(t)?.[rankIdx];
    return {
      ...s,
      previous: histMatch ? formatSetPerf(histMatch) : undefined,
    };
  });
}

/**
 * Enrichit toutes les séries d'une séance avec les performances précédentes par type de série.
 */
export function enrichSessionWithPreviousPerformances(
  session: WorkoutSession,
  history: WorkoutSession[]
): WorkoutSession {
  if (!session) return session;

  const currentSessionId = session.id;

  const updatedBlocks = session.blocks
    ? session.blocks.map((block) => {
        if (block.type === 'single') {
          const ex = block.exercise;
          const updatedSets = enrichSetsWithPrevious(
            ex.sets,
            history,
            ex.exerciseId,
            ex.exerciseName,
            currentSessionId
          );
          return { ...block, exercise: { ...ex, sets: updatedSets } };
        }
        return block;
      })
    : undefined;

  const updatedExercises = session.exercises
    ? session.exercises.map((ex) => {
        const updatedSets = enrichSetsWithPrevious(
          ex.sets,
          history,
          ex.exerciseId,
          ex.exerciseName,
          currentSessionId
        );
        return { ...ex, sets: updatedSets };
      })
    : undefined;

  return {
    ...session,
    blocks: updatedBlocks,
    exercises: updatedExercises,
  };
}
