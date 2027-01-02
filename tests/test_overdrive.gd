extends SceneTree
## Overdrive charge, burst, wire format and the Gauntlet rules built on top of them.

const Gauntlet := preload("res://scripts/combat/gauntlet.gd")
const CannonDuel := preload("res://scripts/combat/cannon_duel.gd")
var failures: Array[String] = []
var checks: int = 0
var router: PlayerInputRouter

func _initialize() -> void:
	_run.call_deferred()

func check(condition: bool, message: String) -> void:
	checks += 1
	if not condition:
		failures.append(message)
		printerr("FAIL: ", message)

func make(kind: GDScript, roster: Array[StringName], config: Dictionary = {}) -> MatchSession:
	var session: MatchSession = kind.new()
	root.add_child(session)
	session.setup(router, roster, config.merged({"skip_intro": true}))
	session.simulation_enabled = false
	for fighter in session.fighters: session.injected_commands[fighter.slot] = FighterCommand.new()
	return session

func place(session: MatchSession, slot: int, x: float) -> void:
	var fighter: Fighter = session.fighters[slot]
	fighter.position = Vector2(x, -3)
	fighter.previous_position = fighter.position
	fighter.velocity = Vector2.ZERO
	fighter.invulnerable = 0.0

func press(session: MatchSession, slot: int) -> void:
	var command := FighterCommand.new()
	command.overdrive = true
	session.injected_commands[slot] = command
	session.step(1.0 / 120.0)
	session.injected_commands[slot] = FighterCommand.new()

func _run() -> void:
	router = PlayerInputRouter.new()
	root.add_child(router)
	router.devices = [-2, -2, -2, -2]
	_test_charge_and_burst()
	_test_wire()
	_test_duel_lock()
	_test_gauntlet()
	_test_titan()
	print("OVERDRIVE TESTS: %d checks, %d failures" % [checks, failures.size()])
	router.queue_free()
	await process_frame
	quit(0 if failures.is_empty() else 1)

func _test_charge_and_burst() -> void:
	var session := make(MatchSession, [&"nova", &"kuren", &"terra", &"momo"])
	var nova: Fighter = session.fighters[0]
	var kuren: Fighter = session.fighters[1]
	for slot in range(4): place(session, slot, [0, 120, 900, -900][slot])
	kuren.apply_hit(nova, nova.data.heavy, 1.0)
	check(nova.overdrive > kuren.overdrive and kuren.overdrive > 0.0, "landing and taking a hit both charge the meter")
	nova.overdrive = 50.0
	press(session, 0)
	check(not nova.overdriven() and is_equal_approx(nova.overdrive, 50.0), "a partial meter cannot ignite")
	place(session, 0, 0)
	place(session, 1, 120)
	nova.overdrive = 100.0
	nova.stun = 0.4
	nova.hitstop = 0.05
	var before: float = session.fighters[2].core
	press(session, 0)
	check(nova.overdriven() and nova.stun == 0.0 and nova.overdrive == 0.0, "a full meter ignites out of hitstun and is spent")
	check(kuren.stun > 0.0 and kuren.velocity.x > 300.0 and kuren.velocity.y < 0.0, "the burst throws a nearby rival away")
	check(session.fighters[2].core == before and session.fighters[2].stun == 0.0, "the burst leaves distant fighters alone")
	check(not nova.can_be_hit(), "ignition has a short safe window")
	nova.charge_overdrive(40.0)
	check(nova.overdrive == 0.0, "the meter does not refill while it burns")
	nova.special_cooldown = 1.0
	session.step(0.1)
	check(nova.special_cooldown < 0.79, "specials recharge faster in Overdrive")
	for i in range(900): session.step(1.0 / 120.0)
	check(not nova.overdriven(), "Overdrive ends")
	nova.overdrive = 10.0
	nova.overdrive_time = 3.0
	session.knock_out(nova, 1)
	check(nova.overdrive_time == 0.0 and nova.overdrive > 20.0, "a KO ends the burn and leaves some charge")
	session.free()

func _test_wire() -> void:
	var session := make(MatchSession, [&"nova", &"kuren", &"terra", &"momo"])
	session.fighters[0].overdrive = 64.0
	session.fighters[1].overdrive_time = 2.5
	var state: Dictionary = MatchWire.capture(session)
	check(MatchWire.valid(state), "a snapshot with Overdrive state validates")
	var copy := make(MatchSession, [&"nova", &"kuren", &"terra", &"momo"])
	check(MatchWire.restore(copy, state) and copy.fighters[0].overdrive == 64.0 and copy.fighters[1].overdrive_time == 2.5, "Overdrive survives a snapshot round trip")
	check(MatchWire.digest(MatchWire.capture(copy)) == MatchWire.digest(state), "restored digest matches")
	state.fighters[0].erase("overdrive")
	check(not MatchWire.valid(state), "a snapshot without the meter is rejected")
	var command := FighterCommand.new()
	command.overdrive = true
	check(NetworkInputBuffer.unpack(NetworkInputBuffer.pack(1, command)).overdrive, "the Overdrive press survives packing")
	var event := MatchWire.event_to_wire(&"overdrive", {"fighter": session.fighters[0], "position": Vector2.ZERO})
	check(MatchWire.valid_event(event) and MatchLink.EVENT_KINDS.has("overdrive"), "the Overdrive event can be relayed")
	var hit := MatchWire.event_to_wire(&"hit", {"fighter": session.fighters[0], "source": session.fighters[1], "attack": Fighter.BURST, "position": Vector2.ZERO, "armored": false})
	check(MatchWire.valid_event(hit), "a burst hit can be relayed")
	# A predicting client must not queue hits. Only the authority resolves them.
	copy.replica = true
	copy.fighters[0].overdrive = 100.0
	copy.fighters[0].step(command, 1.0 / 120.0)
	check(copy.fighters[0].overdriven() and copy.pending_bursts.is_empty(), "prediction ignites locally without dealing damage")
	session.free()
	copy.free()

func _test_duel_lock() -> void:
	var duel := make(CannonDuel, [&"nova", &"terra"])
	duel.fighters[0].charge_overdrive(100.0)
	check(duel.fighters[0].overdrive == 0.0 and not duel.fighters[0].can_overdrive(), "the practice duel keeps Overdrive off")
	duel.free()

func _test_gauntlet() -> void:
	var run := make(Gauntlet, [&"nova", &"kuren", &"terra"], {"bout": 1, "lives": 2, "weapon": ["rail_lance", 22.0], "shell": ["not_a_part", 10.0], "perks": {"servo": 2, "hotcore": 9, "jets": 1}, "overdrive": 40.0})
	var player: Fighter = run.fighters[0]
	check(player.part(&"weapon_arm").definition.id == &"rail_lance" and player.part(&"weapon_arm").condition == 22.0, "a stolen weapon carries into the next bout")
	check(player.part(&"shell").definition.id == player.data.native_shell, "unknown saved gear falls back to the native part")
	check(is_equal_approx(player.perk(&"speed"), 1.24) and is_equal_approx(player.perk(&"damage"), 1.54), "upgrades stack up to their cap")
	check(player.air_jumps() == player.data.air_jumps + 1 and player.overdrive == 40.0, "jump upgrades and charge carry over")
	check(not run.hostile(run.fighters[1], run.fighters[2]) and run.hostile(run.fighters[1], player), "rivals share a team against the player")
	for slot in range(3): place(run, slot, [500, 0, 60][slot])
	var rival: Fighter = run.fighters[1]
	rival._begin_attack(rival.data.heavy)
	rival.attack_time = rival.attack.startup
	rival.facing = 1.0
	check(run.collect_melee_contacts().is_empty(), "rivals cannot hit each other")
	run.knock_out(run.fighters[1], 0)
	check(run.fighters[1].respawn_time == INF and run.outcome.is_empty(), "a rival with no reboots left stays down")
	for i in range(300): run.step(1.0 / 120.0)
	check(not run.fighters[1].alive() and run.phase == &"fight", "the bout continues while a rival is standing")
	run.knock_out(run.fighters[2], 0)
	check(run.outcome == "clear" and run.phase == &"fight", "clearing the last rival holds the final beat")
	for i in range(150): run.step(1.0 / 120.0)
	check(run.phase == &"results" and run.winners() == [0], "then the bout is won")
	run.free()
	run = make(Gauntlet, [&"nova", &"kuren"], {"bout": 0, "lives": 1})
	run.knock_out(run.fighters[0], 1)
	for i in range(150): run.step(1.0 / 120.0)
	check(run.outcome == "out" and run.phase == &"results" and run.winners() == [1], "losing the last life ends the run")
	run.free()
	run = make(Gauntlet, [&"nova", &"kuren"], {"bout": 0, "lives": 2})
	run.elapsed = run.duration - 0.01
	run.step(0.05)
	check(run.outcome == "time" and run.phase == &"results", "the clock can end a bout")
	run.free()
	for index in range(Gauntlet.BOUTS.size()):
		check(StageCatalog.IDS.has(StringName(Gauntlet.BOUTS[index].stage)) and Gauntlet.roster_size(index) <= 4, "bout %d uses a real arena" % index)

func _test_titan() -> void:
	var run := make(Gauntlet, [&"nova", &"terra"], {"bout": Gauntlet.BOUTS.size() - 1, "lives": 3})
	var titan: Fighter = run.fighters[1]
	var normal: MechData = Roster.mech(&"terra")
	check(titan.data.height > normal.height * 1.5 and titan.hurt_rect().size.y > normal.height, "the Titan is larger than its chassis")
	check(Roster.mech(&"terra").height == 205.0, "growing the Titan does not touch the shared roster")
	titan.velocity = Vector2.ZERO
	titan.invulnerable = 0.0
	titan.apply_hit(run.fighters[0], run.fighters[0].data.light, 1.0)
	check(titan.stun == 0.0 and titan.core < 100.0, "light hits hurt the Titan without staggering it")
	titan.apply_hit(run.fighters[0], run.fighters[0].data.heavy, 1.0)
	check(titan.stun > 0.0, "a breaker staggers the Titan")
	run.knock_out(titan, 0)
	check(run.outcome.is_empty(), "the Titan reboots once")
	for i in range(260): run.step(1.0 / 120.0)
	check(titan.alive() and titan.overdrive == 100.0, "its second core starts fully charged")
	run.free()
