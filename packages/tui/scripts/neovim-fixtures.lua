-- Invoked by neovim-fixtures.ts under nvim --clean; editing options retain clean defaults unless a case declares overrides.
local request = vim.json.decode(io.read("*a"))
local results = {}
local case_index, key_index = 0, 1
local case, states
local geometry = { columns = vim.o.columns, lines = vim.o.lines }

local function position(pos)
	return { pos[1], pos[2] }
end

local function selection(mode)
	if mode ~= "v" and mode ~= "V" and mode ~= "\022" then
		return vim.NIL
	end
	local start = vim.fn.getpos("v")
	local head = vim.api.nvim_win_get_cursor(0)
	local selected = { anchor = { start[2], start[3] - 1 }, head = position(head), linewise = mode == "V" }
	if mode == "\022" then
		local a, h = vim.fn.virtcol("v", true), vim.fn.virtcol(".", true)
		selected.block = { left = math.min(a[1], h[1]) - 1, right = math.max(a[2], h[2]) }
	end
	return selected
end

local function observe()
	local mode = vim.fn.mode()
	assert(
		mode == "n" or mode == "v" or mode == "V" or mode == "\022" or mode == "i" or mode == "R",
		"Unsupported checkpoint mode: " .. mode
	)
	local registers = {}
	for _, name in ipairs(request.registers) do
		local kind = vim.fn.getregtype(name)
		registers[name] = { text = vim.fn.getreg(name), linewise = kind == "V" }
		if kind:sub(1, 1) == "\022" then
			registers[name].blockwise = tonumber(kind:sub(2))
		end
	end
	local selected = selection(mode)
	if mode == "v" then
		-- Find the exclusive end of the inclusive Visual character, including combining marks.
		local a, h = selected.anchor, selected.head
		local last = (a[1] > h[1] or (a[1] == h[1] and a[2] > h[2])) and a or h
		local line = vim.api.nvim_buf_get_lines(0, last[1] - 1, last[1], false)[1]
		local next_byte = vim.fn.byteidx(line, vim.fn.charidx(line, last[2]) + 1)
		if last[2] >= #line and last[1] < vim.api.nvim_buf_line_count(0) then
			-- A Visual caret on the line separator includes it, even on a nonempty line.
			selected.last = { last[1] + 1, 0 }
		else
			selected.last = { last[1], next_byte < 0 and #line or next_byte }
		end
	end
	return {
		lines = vim.api.nvim_buf_get_lines(0, 0, -1, false),
		cursor = position(vim.api.nvim_win_get_cursor(0)),
		mode = mode,
		selection = selected,
		registers = registers,
		viewport = case.layout and {
			top = vim.fn.line("w0") - 1,
			width = vim.api.nvim_win_get_width(0),
			height = vim.api.nvim_win_get_height(0),
		} or vim.NIL,
	}
end

local options = {}
for _, name in ipairs({
	"selection",
	"startofline",
	"virtualedit",
	"whichwrap",
	"autoindent",
	"clipboard",
	"iskeyword",
	"tabstop",
	"shiftwidth",
	"expandtab",
	"shiftround",
	"joinspaces",
	"formatoptions",
	"cpoptions",
	"matchpairs",
	"comments",
	"paragraphs",
	"sections",
}) do
	options[name] = vim.o[name]
end

local mappings = {}
for _, mode in ipairs({ "n", "o", "x" }) do
	mappings[mode .. "%"] = vim.fn.maparg("%", mode)
end

local function finish()
	vim.fn.writefile(
		{ vim.json.encode({ neovim = { options = options, mappings = mappings }, cases = results }) },
		request.output
	)
	vim.cmd("qa!")
end

local function checked(fn)
	return function()
		local ok, err = xpcall(fn, debug.traceback)
		if not ok then
			vim.api.nvim_err_writeln(
				string.format("Fixture %s checkpoint %d: %s", case and case.name or "startup", key_index, err)
			)
			vim.cmd("cquit!")
		end
	end
end

local function advance()
	if case then
		vim.fn.writefile({ case.name .. " checkpoint " .. key_index }, request.output .. ".progress")
	end
	if case and key_index <= #case.keys then
		-- <Cmd> runs after the supplied keys without leaving the active editing mode.
		-- This is an input-queue barrier, not a timer-based guess about completion.
		vim.api.nvim_input(case.keys[key_index] .. "<Cmd>lua _G.zaly_fixture_checkpoint()<CR>")
	else
		vim.api.nvim_input("<Esc><Cmd>lua _G.zaly_fixture_next_case()<CR>")
	end
end

_G.zaly_fixture_checkpoint = checked(function()
	table.insert(states, observe())
	key_index = key_index + 1
	vim.schedule(checked(advance))
end)

_G.zaly_fixture_next_case = checked(function()
	case_index = case_index + 1
	case = request.cases[case_index]
	if not case then
		finish()
		return
	end
	vim.cmd("enew!")
	vim.o.columns, vim.o.lines = geometry.columns, geometry.lines
	if case.layout then
		vim.o.columns = case.layout.width
		vim.o.lines = case.layout.height + 2
	end
	for _, name in ipairs({ "autoindent", "tabstop", "shiftwidth", "expandtab", "shiftround", "joinspaces" }) do
		local value = case.options and case.options[name]
		if value == nil then value = options[name] end
		vim.o[name] = value
	end
	vim.cmd("clearjumps")
	vim.fn.setcharsearch({ char = "", forward = 1, ["until"] = 0 })
	-- Initial fixture content is not a user edit and must not join the first command's undo.
	local undo = vim.bo.undolevels
	vim.bo.undolevels = -1
	vim.api.nvim_buf_set_lines(0, 0, -1, false, case.lines)
	vim.bo.undolevels = undo
	vim.api.nvim_win_set_cursor(0, case.cursor)
	for _, name in ipairs(request.registers) do
		vim.fn.setreg(name, "", "v")
	end
	for name, value in pairs(case.seed or {}) do
		local kind = value.blockwise and ("\022" .. value.blockwise) or (value.linewise and "V" or "v")
		vim.fn.setreg(name, value.text, kind)
	end
	key_index, states = 1, {}
	results[case.name] = states
	vim.schedule(checked(advance))
end)

-- Return to Neovim's event loop so nvim_input can process the queued keys.
vim.schedule(checked(advance))
