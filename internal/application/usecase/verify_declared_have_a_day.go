package usecase

import (
	"fmt"

	"github.com/dyoshyy/liftplan/internal/application/apperror"
	"github.com/dyoshyy/liftplan/internal/domain/training/exercise"
	"github.com/dyoshyy/liftplan/internal/domain/training/planning"
	"github.com/dyoshyy/liftplan/internal/domain/training/program"
)

// verifyDeclaredHaveADay は、どの分割にも出られない宣言種目が無いことを確かめる。
//
// 出られるかどうかの判断は planning が持つ。ここに写しを置くと、計画の側と
// 閾値がずれたときに「保存は通るのに軸に出ない」が黙って起きる。
//
// pool に無い宣言種目は planning が返さないので、そのまま通る。種目マスタとの
// 突合は選択を保存するとき（verifySelection）に済ませていて、declared ⊂ selected
// は program.NewProgram が確かめる。ここで見つからないのは保存済みの不整合で
// あり、分割の問題ではない。
func verifyDeclaredHaveADay(pool []*exercise.Exercise, prog *program.Program) error {
	without := planning.DeclaredWithoutADay(pool, prog)
	if len(without) == 0 {
		return nil
	}
	// 1件ずつ直してもらう。宣言の順なので、同じ入力なら同じ種目を指す。
	//
	// 「分割に区分を入れる」「別の分割を選ぶ」とは案内しない。分割は
	// プリセットから選ぶだけで区分は足せず、腹はどのプリセットにも無い（#164）。
	return fmt.Errorf(
		"%w: この分割には、伸ばしたい種目 %q が出られる日が無い。伸ばしたい種目に入れないか、全身法を選ぶこと",
		apperror.ErrInvalidInput, exerciseName(pool, without[0]))
}

// exerciseName は pool から種目の名前を引く。画面に ID は出ないので、
// 利用者に読ませる文言では名前で示す。見つからなければ（起こらないはず
// だが）ID をそのまま使う。
func exerciseName(pool []*exercise.Exercise, id exercise.ExerciseID) string {
	for _, e := range pool {
		if e != nil && e.ID() == id {
			return e.Name()
		}
	}
	return string(id)
}
