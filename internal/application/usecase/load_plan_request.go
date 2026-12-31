package usecase

import (
	"context"
	"errors"
	"fmt"

	"github.com/dyoshyy/liftplan/internal/domain/account"
	"github.com/dyoshyy/liftplan/internal/domain/training"
	"github.com/dyoshyy/liftplan/internal/domain/training/condition"
	"github.com/dyoshyy/liftplan/internal/domain/training/exercise"
	"github.com/dyoshyy/liftplan/internal/domain/training/planning"
	"github.com/dyoshyy/liftplan/internal/domain/training/program"
	"github.com/dyoshyy/liftplan/internal/domain/training/seed"
	"github.com/dyoshyy/liftplan/internal/domain/training/setlog"
)

type planReaders struct {
	exercises  exercise.Reader
	logs       setlog.Reader
	conditions condition.Reader
	programs   program.Reader
}

// loadPlanRequest は計画の導出に渡す入力を集める。
//
// GetSession・GetForecast・GetSubstitute が別々に組み立てると、入力を
// 足したときに1つだけ足し忘れ、画面ごとに計画が食い違う。
//
// purpose は中断のエラーの頭に付ける（「見込みの導出」など）。文言まで
// 共通にすると、読み取りの合間で切れたログからどの口かが読めなくなる。
func loadPlanRequest(
	ctx context.Context, readers planReaders, user account.UserID, date training.Date, purpose string,
) (planning.PlanRequest, error) {
	if date.IsZero() {
		return planning.PlanRequest{}, errors.New("対象日が指定されていない")
	}

	prog, err := readers.programs.Get(ctx, user)
	if err != nil {
		return planning.PlanRequest{}, fmt.Errorf("プログラムの取得に失敗: %w", err)
	}
	// リポジトリの契約違反。(nil, nil) を返されると SessionPlanner の
	// 匿名エラーになり、プレゼンテーション層が「未設定」と判別できない。
	if prog == nil {
		return planning.PlanRequest{}, fmt.Errorf(
			"プログラムの取得: %w", program.ErrProgramNotConfigured)
	}
	// 週目標は保存された持ち物ではなく、設定（頻度と1回の量）から組み直す
	// （D-139、#176）。プログラムはもう週目標を持たない。
	target, err := seed.DefaultWeeklyTarget(prog.Frequency(), prog.SessionVolume())
	if err != nil {
		return planning.PlanRequest{}, fmt.Errorf("週目標が組めない: %w", err)
	}
	// 途中でキャンセルされたら残りの取得をやめる。履歴は全件を読むので、
	// クライアントが切断済みでも最後まで走らせると数十MBを無駄に確保する。
	if err := ctx.Err(); err != nil {
		return planning.PlanRequest{}, fmt.Errorf("%sが中断された: %w", purpose, err)
	}

	pool, err := readers.exercises.FindAll(ctx, user)
	if err != nil {
		return planning.PlanRequest{}, fmt.Errorf("種目の取得に失敗: %w", err)
	}
	history, err := readers.logs.FindAll(ctx, user)
	if err != nil {
		return planning.PlanRequest{}, fmt.Errorf("実績の取得に失敗: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return planning.PlanRequest{}, fmt.Errorf("%sが中断された: %w", purpose, err)
	}

	conditions, err := readers.conditions.FindAll(ctx, user)
	if err != nil {
		return planning.PlanRequest{}, fmt.Errorf("コンディションの取得に失敗: %w", err)
	}

	return planning.PlanRequest{
		Program:    prog,
		Target:     target,
		Pool:       pool,
		History:    history,
		Conditions: conditions,
		Date:       date,
	}, nil
}
