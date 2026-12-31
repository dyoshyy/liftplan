package usecase

import (
	"context"

	"github.com/dyoshyy/liftplan/internal/application/apperror"
	"github.com/dyoshyy/liftplan/internal/domain/account"
	"github.com/dyoshyy/liftplan/internal/domain/training"
	"github.com/dyoshyy/liftplan/internal/domain/training/condition"
	"github.com/dyoshyy/liftplan/internal/domain/training/exercise"
	"github.com/dyoshyy/liftplan/internal/domain/training/planning"
	"github.com/dyoshyy/liftplan/internal/domain/training/program"
	"github.com/dyoshyy/liftplan/internal/domain/training/setlog"
)

// GetSubstituteInput は差し替えの入力。Date は画面が表示している計画の日付。
type GetSubstituteInput struct {
	Date     training.Date
	Replace  exercise.ExerciseID
	Rejected []exercise.ExerciseID
}

// GetSubstitute は今日の補助の代わりを1つ導出するユースケース。
type GetSubstitute struct {
	readers planReaders
	planner planning.SessionPlanner
}

func NewGetSubstitute(
	exercises exercise.Reader,
	logs setlog.Reader,
	conditions condition.Reader,
	programs program.Reader,
	planner planning.SessionPlanner,
) *GetSubstitute {
	return &GetSubstitute{
		readers: planReaders{
			exercises: exercises, logs: logs,
			conditions: conditions, programs: programs,
		},
		planner: planner,
	}
}

func (u *GetSubstitute) Execute(ctx context.Context, user account.UserID, in GetSubstituteInput) (_ planning.PlannedSet, _ bool, err error) {
	defer func() { err = apperror.Classify(err) }()

	req, err := loadPlanRequest(ctx, u.readers, user, in.Date, "代わりの導出")
	if err != nil {
		return planning.PlannedSet{}, false, err
	}
	return u.planner.Substitute(req, in.Replace, in.Rejected)
}
