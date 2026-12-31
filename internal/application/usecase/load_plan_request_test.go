package usecase_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/dyoshyy/liftplan/internal/application/usecase"
	"github.com/dyoshyy/liftplan/internal/domain/training/condition"
	"github.com/dyoshyy/liftplan/internal/domain/training/seed"
	"github.com/dyoshyy/liftplan/internal/domain/training/setlog"
)

// 読み取りが中断されたとき、どの口かがエラーから分かること。
//
// 【変異】loadPlanRequest の1つ目の中断の文言から purpose を外す・呼び出し側の purpose を
// 取り違える → 赤。
func TestPlanUseCases_NameThemselvesWhenInterrupted(t *testing.T) {
	pool, err := seed.Exercises()
	if err != nil {
		t.Fatalf("シードが不正: %v", err)
	}
	logs := &fakeLogs{history: setlog.NewHistory(nil)}
	conditions := &fakeConditions{log: condition.NewConditionLog(nil)}
	prog := &fakeProgram{program: buildProgram(t, pool)}

	tests := []struct {
		name string
		run  func(ctx context.Context) error
		want string
	}{
		{"今日の計画", func(ctx context.Context) error {
			_, err := newGetSession(t, logs, conditions, prog).
				Execute(ctx, testUser, usecase.GetSessionInput{Date: testDate})
			return err
		}, "セッションの導出が中断された"},
		{"先の見込み", func(ctx context.Context) error {
			_, err := newGetForecast(t, logs, conditions, prog).
				Execute(ctx, testUser, usecase.GetForecastInput{Date: testDate})
			return err
		}, "見込みの導出が中断された"},
		{"補助の代わり", func(ctx context.Context) error {
			_, _, err := newGetSubstitute(t, prog).
				Execute(ctx, testUser, usecase.GetSubstituteInput{Date: testDate})
			return err
		}, "代わりの導出が中断された"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			cancel()

			err := tt.run(ctx)
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("キャンセルが伝わっていない: %v", err)
			}
			if !strings.HasPrefix(err.Error(), tt.want) {
				t.Errorf("err = %q, want 先頭が %q", err, tt.want)
			}
		})
	}
}
