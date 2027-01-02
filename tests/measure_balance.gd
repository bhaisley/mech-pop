extends SceneTree
## Unattended balance sampling. Run with --headless --fixed-fps 120 so it outpaces real time.
## -- --bout=N --tries=8 --skill=1    Gauntlet bout N with a bot in the player's seat
## -- --rush=4                        four-bot Pop Rush rounds with Overdrive counts

const Gauntlet := preload("res://scripts/combat/gauntlet.gd")
var options: Dictionary = {"bout": -1, "tries": 8, "skill": 1, "rush": 0}
var rng := RandomNumberGenerator.new()

func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		var pair := arg.trim_prefix("--").split("=")
		if pair.size() == 2 and options.has(pair[0]): options[pair[0]] = int(pair[1])
	rng.seed = 4401
	_run.call_deferred()

func _run() -> void:
	var router := PlayerInputRouter.new()
	root.add_child(router)
	router.devices = [-2, -2, -2, -2]
	for n in range(int(options.rush)):
		var match_up := MatchSession.new()
		root.add_child(match_up)
		match_up.setup(router, _roster(4), {"skip_intro": true, "difficulty": n % 3, "seed": n * 977, "stage": StageCatalog.IDS[n % 8]})
		await match_up.match_finished
		print("RUSH ", JSON.stringify({"level": n % 3, "overdrives": match_up.event_counts.get(&"overdrive", 0), "pops": match_up.event_counts.get(&"core_pop", 0), "parts": match_up.event_counts.get(&"part_pop", 0), "scores": match_up.fighters.map(func(f: Fighter) -> int: return f.score)}))
		match_up.queue_free()
		await process_frame
	if int(options.bout) >= 0:
		var cleared := 0
		var lost := 0
		var late := 0
		var seconds := 0.0
		for n in range(int(options.tries)):
			var run: MatchSession = Gauntlet.new()
			root.add_child(run)
			var perks: Dictionary = {}
			for i in range(int(options.bout)):
				var id: String = Gauntlet.PERKS.keys()[rng.randi_range(0, 9)]
				perks[id] = int(perks.get(id, 0)) + 1
			run.setup(router, _roster(Gauntlet.roster_size(options.bout)), {"skip_intro": true, "bout": options.bout, "lives": 3, "perks": perks, "seed": n * 977})
			run.fighters[0].brain.difficulty = int(options.skill)
			await run.match_finished
			cleared += int(run.outcome == "clear")
			late += int(run.outcome == "time")
			lost += 3 - run.stocks[0]
			seconds += run.elapsed
			run.queue_free()
			await process_frame
		var tries := float(options.tries)
		print("BOUT ", int(options.bout) + 1, " skill ", options.skill, " cleared ", cleared, "/", options.tries, " timeouts ", late, " lives lost ", snappedf(lost / tries, 0.01), " avg seconds ", snappedf(seconds / tries, 0.1))
	quit()

func _roster(count: int) -> Array[StringName]:
	var pool: Array[StringName] = Roster.IDS.duplicate()
	var picked: Array[StringName] = []
	while picked.size() < count: picked.append(pool.pop_at(rng.randi_range(0, pool.size() - 1)))
	return picked
