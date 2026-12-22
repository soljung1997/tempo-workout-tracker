import type { User } from "../../domain/models/user";
import type { WorkoutSession } from "../../domain/models/workoutSession";
import type { SessionExercise } from "../../domain/models/sessionExercise";
import type {
    CreateWorkoutSessionInput,
    WorkoutSessionRepository
} from "../../data/repositories/workoutSession/workoutSessionRepository";
import type { SessionExerciseRepository } from "../../data/repositories/sessionExercise/sessionExerciseRepository";

import type { TransactionRunner } from "../../data/db/sqliteTransactionRunner";

export type ActiveWorkout = {
    session: WorkoutSession;
    exercises: SessionExercise[];
};

// Starting can end in two expected ways. "already_active" is not an error:
// the screen should offer to resume `existingSession` instead.
export type StartWorkoutResult =
    | { kind: "started"; workout: ActiveWorkout }
    | { kind: "already_active"; existingSession: WorkoutSession };

export type WorkoutSessionService = {
    startWorkout(input: CreateWorkoutSessionInput): Promise<StartWorkoutResult>;
    resumeWorkout(userId: User["id"]): Promise<ActiveWorkout | null>;
    discardWorkout(sessionId: WorkoutSession["id"]): Promise<void>;
};

export function createWorkoutSessionService(
    workoutSessionRepository: WorkoutSessionRepository,
    sessionExerciseRepository: SessionExerciseRepository,
    transactionRunner: TransactionRunner
): WorkoutSessionService {
    return {
        async startWorkout(input) {
            return transactionRunner.run<StartWorkoutResult>(async (repositories) => {
                const existingSession =
                    await repositories.workoutSessions.findInProgressByUserId(
                        input.userId
                    );

                if (existingSession) {
                    return { kind: "already_active", existingSession };
                }

                const workoutPlanId = input.workoutPlanId;

                if (!workoutPlanId) {
                    throw new Error("A workout plan is required to start this workout");
                }

                if (input.plannedWorkoutId) {
                    const plannedWorkout =
                        await repositories.plannedWorkouts.findById(input.plannedWorkoutId);

                    if (!plannedWorkout) {
                        throw new Error("No planned workout found.");
                    }

                    if (plannedWorkout.status !== "planned") {
                        throw new Error("Planned workout's status is not planned");
                    }

                    if (plannedWorkout.workoutPlanId !== workoutPlanId) {
                        throw new Error("Workout plan id does not match.");
                    }
                }

                const planExercises =
                    await repositories.planExercises.listActiveByWorkoutPlanId(workoutPlanId);

                // Exercises can't be added mid-session in the MVP, so an empty plan
                // would start a session the user can do nothing with.
                if (planExercises.length === 0) {
                    throw new Error("This workout plan has no exercises");
                }

                const session = await repositories.workoutSessions.create(input);

                if (session.plannedWorkoutId) {
                    await repositories.plannedWorkouts.update({
                        id: session.plannedWorkoutId,
                        status: "in_progress",
                    });
                }

                // Copy plan exercises as snapshots so later plan edits don't change this session.
                const exercises: SessionExercise[] = [];

                for (const planExercise of planExercises) {
                    const exercise = await repositories.exercises.findById(planExercise.exerciseId);

                    if (!exercise) {
                        throw new Error("Exercise not found");
                    }

                    const sessionExercise = await repositories.sessionExercises.create({
                        workoutSessionId: session.id,
                        exerciseId: planExercise.exerciseId,
                        exerciseNameSnapshot: exercise.name,
                        targetSets: planExercise.targetSets,
                        targetReps: planExercise.targetReps,
                        targetWeight: planExercise.targetWeight,
                        targetRestSeconds: planExercise.targetRestSeconds,
                        orderIndex: planExercise.orderIndex,
                        notes: planExercise.notes,
                    });

                    exercises.push(sessionExercise);
                }

                return { kind: "started", workout: { session, exercises } };
            });
        },

        // Read-only, so no transaction. Returns the saved rows as-is, so the
        // original start time and snapshots are preserved.
        async resumeWorkout(userId) {
            const session = await workoutSessionRepository.findInProgressByUserId(userId);

            if (!session) {
                return null;
            }

            const exercises = await sessionExerciseRepository.listByWorkoutSessionId(session.id);

            return { session, exercises };
        },

        async discardWorkout(sessionId) {
            await transactionRunner.run(async (repositories) => {
                const session = await repositories.workoutSessions.findById(sessionId);

                if (!session) {
                    throw new Error("No workout session found.");
                }

                // Throws if the session is no longer in progress.
                await repositories.workoutSessions.discard(sessionId);

                if (!session.plannedWorkoutId) {
                    return;
                }

                const plannedWorkout =
                    await repositories.plannedWorkouts.findById(session.plannedWorkoutId);

                // Only undo the status this session set. Leave any other status alone.
                if (plannedWorkout?.status === "in_progress") {
                    await repositories.plannedWorkouts.update({
                        id: plannedWorkout.id,
                        status: "planned",
                    });
                }
            });
        },
    };
}
