extends MatchSession
## One bout of a solo run. The page carries gear, lives and upgrades between bouts.

# level: bot difficulty. stocks: reboots each rival gets before it stays down.
# soft: how much extra wear and Core damage rivals take. hit: how hard they hit back.
const BOUTS: Array[Dictionary] = [
	{"name": "Warm-up", "stage": "skyport", "rivals": 1, "level": 0, "stocks": 1, "soft": 3.0, "hit": 0.60},
	{"name": "Two on one", "stage": "neon_alley", "rivals": 2, "level": 0, "stocks": 1, "soft": 3.2, "hit": 0.42},
	{"name": "Scrap duel", "stage": "junk_fields", "rivals": 1, "level": 1, "stocks": 2, "soft": 3.8, "hit": 0.70},
	{"name": "Crossfire", "stage": "tideglass_station", "rivals": 2, "level": 1, "stocks": 1, "soft": 3.2, "hit": 0.44},
	{"name": "Swarm", "stage": "blossom_core", "rivals": 3, "level": 0, "stocks": 1, "soft": 3.6, "hit": 0.30},
	{"name": "Ace hunter", "stage": "aurora_relay", "rivals": 1, "level": 2, "stocks": 2, "soft": 2.8, "hit": 0.80},
	{"name": "Last stand", "stage": "cinder_foundry", "rivals": 3, "level": 1, "stocks": 1, "soft": 3.5, "hit": 0.28},
	{"name": "Titan", "stage": "reactor_ring", "rivals": 1, "level": 2, "stocks": 2, "soft": 1.7, "hit": 0.90, "titan": true},
]
const PERKS: Dictionary = {
	"servo": {"name": "Servo Legs", "text": "Move 12% faster on the ground and in the air.", "max": 3},
	"breaker": {"name": "Breaker Coils", "text": "Wear enemy parts down 35% faster.", "max": 3},
	"hotcore": {"name": "Hot Core", "text": "Deal 18% more Core damage.", "max": 3},
	"plating": {"name": "Thick Plating", "text": "Take 15% less Core damage.", "max": 3},
	"dynamo": {"name": "Dynamo", "text": "Charge Overdrive 40% faster.", "max": 2},
	"longburn": {"name": "Long Burn", "text": "Overdrive lasts 3 seconds longer.", "max": 2},
	"cycler": {"name": "Rapid Cycler", "text": "Specials recharge 30% faster.", "max": 2},
	"jets": {"name": "Spare Jets", "text": "Gain one more jump in midair.", "max": 1},
	"coupler": {"name": "Fresh Couplers", "text": "Stolen parts mount at full condition.", "max": 1},
	"scrapheart": {"name": "Scrap Heart", "text": "Every KO you land restores 35 Core.", "max": 2},
	"spare": {"name": "Spare Core", "text": "Gain one more life for this run.", "max": 2},
}
const TITAN_SCALE: float = 1.55
const TIME_LIMIT: float = 150.0

var bout: int = 0
var stocks: Array[int] = []
var heal_on_ko: float = 0.0
var outcome: String = ""
var ending: float = -1.0
var decisive: bool = false

static func perk_values(owned: Dictionary) -> Dictionary:
	var n := func(id: String) -> int: return clampi(int(owned.get(id, 0)), 0, int(PERKS[id].max))
	return {
		&"speed": 1.0 + 0.12 * n.call("servo"), &"breaker": 1.0 + 0.35 * n.call("breaker"),
		&"damage": 1.0 + 0.18 * n.call("hotcore"), &"armor": pow(0.85, n.call("plating")),
		&"charge": 1.0 + 0.4 * n.call("dynamo"), &"burn": 3.0 * n.call("longburn"),
		&"cycle": 1.0 + 0.3 * n.call("cycler"), &"jumps": float(n.call("jets")),
		&"coupler": 1.0 if n.call("coupler") > 0 else 0.5,
	}

static func roster_size(index: int) -> int:
	return 1 + int(BOUTS[clampi(index, 0, BOUTS.size() - 1)].rivals)

func setup(router: PlayerInputRouter, selections: Array[StringName], config: Dictionary = {}) -> void:
	bout = clampi(int(config.get("bout", 0)), 0, BOUTS.size() - 1)
	var rules: Dictionary = BOUTS[bout]
	config = config.merged({"stage": rules.stage, "duration": TIME_LIMIT, "difficulty": rules.level}, true)
	super.setup(router, selections, config)
	var owned: Dictionary = config.get("perks", {}) if config.get("perks") is Dictionary else {}
	var player := fighters[0]
	player.perks = perk_values(owned)
	player.overdrive = clampf(float(config.get("overdrive", 0.0)), 0.0, Fighter.OVERDRIVE_FULL)
	heal_on_ko = 35.0 * clampi(int(owned.get("scrapheart", 0)), 0, 2)
	stocks = [clampi(int(config.get("lives", 3)), 1, 9)]
	teams = [0]
	for slot in range(1, fighters.size()):
		var rival := fighters[slot]
		stocks.append(int(rules.stocks))
		teams.append(1)
		rival.perks = {&"armor": rules.soft, &"plating": rules.soft, &"damage": rules.hit, &"breaker": rules.hit}
		rival.facing = -1.0
		if rules.get("titan", false): _enlarge(rival)
	_carry(player, config.get("weapon"), &"weapon_arm")
	_carry(player, config.get("shell"), &"shell")

func _enlarge(rival: Fighter) -> void:
	# The chassis resource is shared with the roster, so grow a private copy.
	var frame: MechData = rival.data.duplicate()
	frame.height *= TITAN_SCALE
	frame.width *= TITAN_SCALE
	frame.mass *= 2.2
	frame.speed *= 0.82
	frame.jump_speed *= 1.08
	rival.data = frame
	rival.body_scale = TITAN_SCALE
	rival.heavy_frame = true
	var capsule: CapsuleShape2D = (rival.get_child(0) as CollisionShape2D).shape
	capsule.radius = frame.width * 0.38
	capsule.height = frame.height * 0.89
	rival.get_child(0).position.y = -capsule.height * 0.5

func _carry(player: Fighter, saved: Variant, slot: StringName) -> void:
	# Gear is [id, condition]. Anything unexpected leaves the native part in place.
	if not saved is Array or saved.size() != 2 or not Roster.all_modules().has(StringName(str(saved[0]))): return
	var definition: ModuleData = Roster.part(StringName(str(saved[0])))
	if definition.slot != slot: return
	var item: PartInstance = player.part(slot)
	item.definition = definition
	item.condition = clampf(float(saved[1]), 1.0, definition.maximum)

func knock_out(fighter: Fighter, credited_slot: int, ring_out: bool = false) -> void:
	if fighter.respawn_time > 0.0 or ending >= 0.0: return
	stocks[fighter.slot] -= 1
	# Set before the KO is announced so listeners can tell the last one apart.
	decisive = stocks[0] <= 0 or stocks.slice(1).all(func(left: int) -> bool: return left <= 0)
	super.knock_out(fighter, credited_slot, ring_out)
	if stocks[fighter.slot] <= 0: fighter.respawn_time = INF
	if fighter.slot != 0 and fighters[0].alive() and heal_on_ko > 0.0:
		fighters[0].core = minf(100.0, fighters[0].core + heal_on_ko)
	if stocks[0] <= 0: _finish("out")
	elif decisive: _finish("clear")

func _respawn(fighter: Fighter) -> void:
	super._respawn(fighter)
	# The Titan's second core comes online angry.
	if fighter.heavy_frame: fighter.overdrive = Fighter.OVERDRIVE_FULL

func _finish(result: String) -> void:
	outcome = result
	ending = 1.1

func step(delta: float) -> void:
	if phase == &"fight" and outcome.is_empty() and elapsed + delta >= duration: outcome = "time"
	super.step(delta)
	if phase == &"results": return
	if ending < 0.0 or paused: return
	# Let the last KO land before the bout card covers it.
	ending -= delta
	if ending <= 0.0:
		phase = &"results"
		broadcast(&"match_end", {"winners": winners()})
		match_finished.emit()

func winners() -> Array[int]:
	if outcome == "clear": return [0]
	var rivals: Array[int] = []
	for slot in range(1, fighters.size()): rivals.append(slot)
	return rivals
