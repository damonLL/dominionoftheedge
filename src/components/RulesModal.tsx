import { useEscape } from "../use-escape";

export function RulesModal({ onClose }: { onClose: () => void }) {
  useEscape(onClose);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="rules-title" onClick={onClose}>
      <div className="modal panel" onClick={(e) => e.stopPropagation()}>
        <div className="eyebrow">Briefing</div>
        <h2 id="rules-title" className="modal__title">Rules of engagement</h2>
        <ol className="rules">
          <li><strong>Everyone moves at once.</strong> Each commander secretly gives one order to every fleet. When all orders are locked, the round resolves.</li>
          <li><strong>Three orders.</strong> <em>Move</em> along a hyperlane to a neighbouring system. <em>Hold</em> where you are. <em>Support</em> another fleet's move or hold, from a system next to where the action is.</li>
          <li><strong>Strength decides.</strong> Every fleet has strength 1, plus 1 for each support. The strongest fleet trying to enter a system gets in, if it beats the defender. Ties bounce and nobody moves.</li>
          <li><strong>Cut supply lines.</strong> Attacking a supporting fleet cuts its support, unless the attack comes from the system it's supporting against.</li>
          <li><strong>Losers are destroyed.</strong> A fleet forced out of its system is lost. You can't attack your own fleets or help an enemy destroy one.</li>
          <li><strong>Worlds are supply.</strong> End a round on a supply world to claim it. Each world you hold supports one fleet. New fleets appear at your free home worlds; if you lose worlds, you lose fleets.</li>
          <li><strong>Win.</strong> Hold 11 of the 21 supply worlds, be the last faction standing, or lead when the round limit is reached.</li>
        </ol>
        <p className="modal__foot">Based on the board game Diplomacy, simplified: one kind of fleet, no convoys, no retreats.</p>
        <button className="btn btn--primary" onClick={onClose}>Understood</button>
      </div>
    </div>
  );
}
