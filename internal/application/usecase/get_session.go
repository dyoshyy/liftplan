// Package usecase はアプリケーション層。
//
// ユースケースはデータを集めてドメインに渡すだけで、判断は一切しない。
// 判断がここに漏れ出したら、それはドメイン層に置くべきもの。
//
// **利用者は ctx の直後、第2引数で受け取る。**入力の構造体
// （GetSessionInput など）に混ぜない。入力は送り主が書いたリクエストから
// 組み立てられるので、所有者をそこに置くと、送り主が名乗った
// 名前で他人の記録を読み書きできる形が1回のミスで作れる。所有者は
// 認証から来るもので、入力から来るものではない。位置を全ての口で
// 揃えているのは、呼び出し側が並びを覚えずに済むようにするため。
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

type GetSessionInput struct {
	Date training.Date
}

// GetSession は指定日のセッションを導出するユースケース。
type GetSession struct {
	readers planReaders
	planner planning.SessionPlanner
}

func NewGetSession(
	exercises exercise.Reader,
	logs setlog.Reader,
	conditions condition.Reader,
	programs program.Reader,
	planner planning.SessionPlanner,
) *GetSession {
	return &GetSession{
		readers: planReaders{
			exercises: exercises, logs: logs,
			conditions: conditions, programs: programs,
		},
		planner: planner,
	}
}

func (u *GetSession) Execute(ctx context.Context, user account.UserID, in GetSessionInput) (_ planning.PlannedSession, err error) {
	// 出口で1度だけ翻訳する。return ごとに書くと、経路が増えたときに
	// 包み忘れた1本だけが 500 で返る。
	defer func() { err = apperror.Classify(err) }()

	req, err := loadPlanRequest(ctx, u.readers, user, in.Date, "セッションの導出")
	if err != nil {
		return planning.PlannedSession{}, err
	}
	return u.planner.Plan(req)
}
