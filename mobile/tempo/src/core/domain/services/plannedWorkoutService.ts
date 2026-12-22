import type { PlannedWorkout } from "../models/plannedWorkout";
import type { 
    CreatePlannedWorkoutInput, 
    UpdatePlannedWorkoutInput,
    ListActiveByDateInput,
    ListActiveByDateRangeInput,
    PlannedWorkoutRepository
} from "../../data/repositories/plannedWorkout/plannedWorkoutRepository";

import type { User } from "../models/user";

// Thrown when a planned workout can't be edited or cancelled because of its status
// (for example, its session is in progress). Screens can check `instanceof`.
export class PlannedWorkoutLockedError extends Error {
    readonly status: PlannedWorkout["status"];

    constructor(status: PlannedWorkout["status"]) {
        super(`A planned workout with status "${status}" can't be changed`);
        this.name = "PlannedWorkoutLockedError";
        this.status = status;
    }
}

export type PlannedWorkoutService = {
    scheduleWorkoutPlan(input: CreatePlannedWorkoutInput): Promise<PlannedWorkout>;
    updatePlannedWorkout(input: UpdatePlannedWorkoutInput): Promise<PlannedWorkout>;
    cancelPlannedWorkout(id: PlannedWorkout["id"]): Promise<PlannedWorkout>;
    getPlannedWorkoutById(id: PlannedWorkout["id"]): Promise<PlannedWorkout | null>;
    listPlannedWorkoutsForUser(id: User["id"]): Promise<PlannedWorkout[]>;
    listPlannedWorkoutsForDate(input: ListActiveByDateInput): Promise<PlannedWorkout[]>;
    listPlannedWorkoutsForDateRange(input: ListActiveByDateRangeInput): Promise<PlannedWorkout[]>;
};

export function createPlannedWorkoutService(
    plannedWorkoutRepository: PlannedWorkoutRepository
): PlannedWorkoutService {
    // Allow-list: only a workout that is still "planned" may be edited or cancelled.
    async function assertEditable(id: PlannedWorkout["id"]): Promise<void> {
        const plannedWorkout = await plannedWorkoutRepository.findById(id);

        if (!plannedWorkout) {
            throw new Error("No planned workout found.");
        }

        if (plannedWorkout.status !== "planned") {
            throw new PlannedWorkoutLockedError(plannedWorkout.status);
        }
    }

    return {
        async scheduleWorkoutPlan(input) {
            return plannedWorkoutRepository.create(input);
        },

        async updatePlannedWorkout(input) {
            await assertEditable(input.id);

            return plannedWorkoutRepository.update(input);
        },

        async cancelPlannedWorkout(id) {
            await assertEditable(id);

            return plannedWorkoutRepository.update({
                id,
                status: "cancelled",
            });
        },

        async getPlannedWorkoutById(id) {
            return plannedWorkoutRepository.findById(id);
        },

        async listPlannedWorkoutsForUser(id) {
            return plannedWorkoutRepository.listActiveByUserId(id);
        },

        async listPlannedWorkoutsForDate(input) {
            return plannedWorkoutRepository.listActiveByDate(input);
        },

        async listPlannedWorkoutsForDateRange(input) {
            return plannedWorkoutRepository.listActiveByDateRange(input);
        },
    };
}