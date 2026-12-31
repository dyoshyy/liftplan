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

type GetForecastInput struct {
	Date training.Date
}

// GetForecast は指定日を起点に、頻度ぶんの先の回をまとめて導出する
// ユースケース。今日の応答とは別の口にするのは、毎回開く「今日」の
// 読み込みに、見ないかもしれない先の回の分まで混ぜないため。
type GetForecast struct {
	readers planReaders
	planner planning.SessionPlanner
}

func NewGetForecast(
	exercises exercise.Reader,
	logs setlog.Reader,
	conditions condition.Reader,
	programs program.Reader,
	planner planning.SessionPlanner,
) *GetForecast {
	return &GetForecast{
		readers: planReaders{
			exercises: exercises, logs: logs,
			conditions: conditions, programs: programs,
		},
		planner: planner,
	}
}

func (u *GetForecast) Execute(ctx context.Context, user account.UserID, in GetForecastInput) (_ []planning.PlannedSession, err error) {
	defer func() { err = apperror.Classify(err) }()

	req, err := loadPlanRequest(ctx, u.readers, user, in.Date, "見込みの導出")
	if err != nil {
		return nil, err
	}
	return u.planner.Forecast(req)
}
