/*
 * Loadout Codes
 *
 * Applies a skin loadout made with the loadout builder page:
 *   /lo 1/3 <data>   (or !lo, or sm_lo in the console)
 *
 * Writes into the databases of kgns "Weapons & Knives" and "Gloves", then
 * reloads those plugins so they read the new values. The code format is
 * documented in loadout/builder/codec.js; change both together.
 */

#include <sourcemod>
#include <sdktools>
#include <PTaH>

#pragma semicolon 1
#pragma newdecls required
#pragma dynamic 65536

#define PLUGIN_VERSION "1.3.1"

#define CODE_VERSION   1
#define MAX_PARTS      10
#define PART_LEN       100
#define MAX_CODE       (MAX_PARTS * PART_LEN + 1)
#define MAX_BYTES      800
#define PART_TIMEOUT   120.0
#define APPLY_COOLDOWN 10.0
// Time for the skin plugins to reload and read the new values before the
// weapons/gloves a player is holding get swapped for freshly skinned ones.
#define REFRESH_DELAY  3.0

#define TAG_KNIFE      0xF0
#define TAG_GLOVES_T   0xF1
#define TAG_GLOVES_CT  0xF2
#define TAG_SPAWN      0xF3
#define TAG_SLOTS      0xF4
#define SLOTS_MASK     0x3F
#define SPAWN_NONE     0xFF
#define SEED_RANDOM    0xFFFF
#define KNIFE_RANDOM   0xFF

#define PREFIX " \x04[Loadout]\x01"

public Plugin myinfo =
{
	name = "Loadout Codes",
	author = "Schmarsch",
	description = "Apply a skin loadout from a code (/lo)",
	version = PLUGIN_VERSION,
	url = "https://github.com/Schmarsch/csgo-server"
};

// Column names of the weapons plugin, in the order of its weapon list
// (g_WeaponClasses in kgns/weapons, without "weapon_"). Code tags 0..52
// index into this list, so the order must not change.
char g_Columns[][] =
{
	/* 0*/ "awp", /* 1*/ "ak47", /* 2*/ "m4a1", /* 3*/ "m4a1_silencer", /* 4*/ "deagle",
	/* 5*/ "usp_silencer", /* 6*/ "hkp2000", /* 7*/ "glock", /* 8*/ "elite", /* 9*/ "p250",
	/*10*/ "cz75a", /*11*/ "fiveseven", /*12*/ "tec9", /*13*/ "revolver", /*14*/ "nova",
	/*15*/ "xm1014", /*16*/ "mag7", /*17*/ "sawedoff", /*18*/ "m249", /*19*/ "negev",
	/*20*/ "mp9", /*21*/ "mac10", /*22*/ "mp7", /*23*/ "ump45", /*24*/ "p90",
	/*25*/ "bizon", /*26*/ "famas", /*27*/ "galilar", /*28*/ "ssg08", /*29*/ "aug",
	/*30*/ "sg556", /*31*/ "scar20", /*32*/ "g3sg1", /*33*/ "knife_karambit",
	/*34*/ "knife_m9_bayonet", /*35*/ "bayonet", /*36*/ "knife_survival_bowie",
	/*37*/ "knife_butterfly", /*38*/ "knife_flip", /*39*/ "knife_push", /*40*/ "knife_tactical",
	/*41*/ "knife_falchion", /*42*/ "knife_gut", /*43*/ "knife_ursus",
	/*44*/ "knife_gypsy_jackknife", /*45*/ "knife_stiletto", /*46*/ "knife_widowmaker",
	/*47*/ "mp5sd", /*48*/ "knife_css", /*49*/ "knife_cord", /*50*/ "knife_canis",
	/*51*/ "knife_outdoor", /*52*/ "knife_skeleton"
};

// Item definition index of each entry above (g_iWeaponDefIndex in kgns/weapons).
int g_DefIndex[] =
{
	/* 0*/ 9, /* 1*/ 7, /* 2*/ 16, /* 3*/ 60, /* 4*/ 1, /* 5*/ 61, /* 6*/ 32, /* 7*/ 4, /* 8*/ 2,
	/* 9*/ 36, /*10*/ 63, /*11*/ 3, /*12*/ 30, /*13*/ 64, /*14*/ 35, /*15*/ 25, /*16*/ 27, /*17*/ 29,
	/*18*/ 14, /*19*/ 28, /*20*/ 34, /*21*/ 17, /*22*/ 33, /*23*/ 24, /*24*/ 19, /*25*/ 26, /*26*/ 10,
	/*27*/ 13, /*28*/ 40, /*29*/ 8, /*30*/ 39, /*31*/ 38, /*32*/ 11, /*33*/ 507, /*34*/ 508, /*35*/ 500,
	/*36*/ 514, /*37*/ 515, /*38*/ 505, /*39*/ 516, /*40*/ 509, /*41*/ 512, /*42*/ 506,
	/*43*/ 519, /*44*/ 520, /*45*/ 522, /*46*/ 523, /*47*/ 23, /*48*/ 503, /*49*/ 517,
	/*50*/ 518, /*51*/ 521, /*52*/ 525
};

Database g_WeaponsDb;
Database g_GlovesDb;
bool g_WeaponsSqlite;
bool g_GlovesSqlite;
char g_WeaponsPrefix[16];
char g_GlovesPrefix[16];

char g_Parts[MAXPLAYERS + 1][MAX_PARTS][PART_LEN + 1];
int g_PartsTotal[MAXPLAYERS + 1];
float g_PartsTime[MAXPLAYERS + 1];
float g_LastApply[MAXPLAYERS + 1];
float g_ConnectTime[MAXPLAYERS + 1];
// Code sent before Steam confirmed the player's ID; applied once it does.
char g_Pending[MAXPLAYERS + 1][MAX_CODE];

// Spawn weapons (deathmatch): weapon list indexes, -1 = none.
int g_SpawnPrimary[MAXPLAYERS + 1] = { -1, ... };
int g_SpawnSecondary[MAXPLAYERS + 1] = { -1, ... };
bool g_SpawnEnabled[MAXPLAYERS + 1] = { true, ... };
// Loadout slot choices, one bit each (see g_SlotDefault / g_SlotAlt).
int g_Slots[MAXPLAYERS + 1];

// Buy-menu slots with two weapons. A legacy server has no inventory, so
// CS:GO always hands out the first one; with the bit set we swap it.
// The order matches SLOT_CHOICES in builder/codec.js.
char g_SlotDefault[][] = { "weapon_m4a1", "weapon_hkp2000", "weapon_fiveseven", "weapon_tec9", "weapon_deagle", "weapon_mp7" };
char g_SlotAlt[][] = { "weapon_m4a1_silencer", "weapon_usp_silencer", "weapon_cz75a", "weapon_cz75a", "weapon_revolver", "weapon_mp5sd" };

ConVar g_GameType;
ConVar g_GameMode;

// True while this plugin hands out an item (see OnGiveNamedItemPre).
bool g_Giving;

public void OnPluginStart()
{
	RegConsoleCmd("sm_lo", Command_Lo, "Apply a loadout code: sm_lo <part>/<total> <data>");
	RegConsoleCmd("sm_loadout", Command_Lo, "Apply a loadout code: sm_loadout <part>/<total> <data>");
	RegConsoleCmd("sm_sw", Command_SpawnWeapons, "Turn your deathmatch spawn weapons on or off");
	RegAdminCmd("sm_lo_auth", Command_AuthStatus, ADMFLAG_GENERIC, "Show which players Steam has confirmed");

	g_GameType = FindConVar("game_type");
	g_GameMode = FindConVar("game_mode");
	HookEvent("player_spawn", Event_PlayerSpawn);
	PTaH(PTaH_GiveNamedItemPre, Hook, OnGiveNamedItemPre);
	PTaH(PTaH_WeaponCanUsePre, Hook, OnWeaponCanUsePre);
}

// Deathmatch refuses custom knives, so players spawn without one. The
// weapons plugin fixes this only if the server was already in deathmatch
// when it loaded; this checks the current mode every time instead.
public Action OnWeaponCanUsePre(int client, int weapon, bool &canUse)
{
	if (canUse || !IsDeathmatch() || client <= 0 || client > MaxClients || !IsValidEdict(weapon))
	{
		return Plugin_Continue;
	}
	if (!HasEntProp(weapon, Prop_Send, "m_iItemDefinitionIndex")
		|| !IsKnifeDefIndex(GetEntProp(weapon, Prop_Send, "m_iItemDefinitionIndex")))
	{
		return Plugin_Continue;
	}
	canUse = true;
	return Plugin_Changed;
}

// Without this, CS:GO may hand out the default weapon of a slot instead of
// the requested one (e.g. a P2000 instead of a USP-S), because a legacy
// server has no inventory loadout to look at.
public Action OnGiveNamedItemPre(int client, char classname[64], CEconItemView &item, bool &ignoredView, bool &originNull, float origin[3])
{
	if (g_Giving)
	{
		ignoredView = true;
		return Plugin_Changed;
	}
	// Loadout slots: e.g. M4A1-S instead of M4A4, wherever the weapon
	// comes from (buy menu, round start, deathmatch).
	if (client < 1 || client > MaxClients || g_Slots[client] == 0)
	{
		return Plugin_Continue;
	}
	for (int i = 0; i < sizeof(g_SlotDefault); i++)
	{
		if ((g_Slots[client] & (1 << i)) && StrEqual(classname, g_SlotDefault[i]))
		{
			strcopy(classname, sizeof(classname), g_SlotAlt[i]);
			ignoredView = true;
			return Plugin_Changed;
		}
	}
	return Plugin_Continue;
}

int GiveItem(int client, const char[] classname)
{
	g_Giving = true;
	int entity = GivePlayerItem(client, classname);
	g_Giving = false;
	return entity;
}

public void OnConfigsExecuted()
{
	// The skin plugins create these ConVars; use the same databases and prefixes.
	char name[64];

	ReadConVar("sm_weapons_db_connection", name, sizeof(name), "storage-local");
	ReadConVar("sm_weapons_table_prefix", g_WeaponsPrefix, sizeof(g_WeaponsPrefix), "");
	if (g_WeaponsDb == null)
	{
		Database.Connect(OnWeaponsDbConnected, name);
	}

	ReadConVar("sm_gloves_db_connection", name, sizeof(name), "storage-local");
	ReadConVar("sm_gloves_table_prefix", g_GlovesPrefix, sizeof(g_GlovesPrefix), "");
	if (g_GlovesDb == null)
	{
		Database.Connect(OnGlovesDbConnected, name);
	}
}

void ReadConVar(const char[] cvar, char[] buffer, int maxlen, const char[] fallback)
{
	ConVar cv = FindConVar(cvar);
	if (cv == null)
	{
		strcopy(buffer, maxlen, fallback);
		return;
	}
	cv.GetString(buffer, maxlen);
}

public void OnWeaponsDbConnected(Database db, const char[] error, any data)
{
	if (db == null)
	{
		LogError("Cannot connect to the weapons database: %s", error);
		return;
	}
	g_WeaponsDb = db;
	g_WeaponsSqlite = IsSqlite(db);

	// Our own tables for spawn weapons and loadout slots, next to the
	// weapons plugin's tables.
	char query[512];
	Transaction txn = new Transaction();
	FormatEx(query, sizeof(query),
		"CREATE TABLE IF NOT EXISTS %sloadout_spawn (steamid varchar(32) NOT NULL PRIMARY KEY, primary_index int NOT NULL DEFAULT -1, secondary_index int NOT NULL DEFAULT -1, enabled int NOT NULL DEFAULT 1)",
		g_WeaponsPrefix);
	txn.AddQuery(query);
	FormatEx(query, sizeof(query),
		"CREATE TABLE IF NOT EXISTS %sloadout_slots (steamid varchar(32) NOT NULL PRIMARY KEY, slots int NOT NULL DEFAULT 0)",
		g_WeaponsPrefix);
	txn.AddQuery(query);
	db.Execute(txn, OnTablesReady, OnTablesFailed);
}

public void OnTablesFailed(Database db, any data, int numQueries, const char[] error, int failIndex, any[] queryData)
{
	LogError("Cannot create the loadout tables: %s", error);
}

public void OnTablesReady(Database db, any data, int numQueries, DBResultSet[] results, any[] queryData)
{
	// Players already on the server (plugin loaded late).
	for (int client = 1; client <= MaxClients; client++)
	{
		if (IsClientInGame(client) && !IsFakeClient(client) && IsClientAuthorized(client))
		{
			LoadSpawnWeapons(client);
		}
	}
}

public void OnClientPostAdminCheck(int client)
{
	if (IsFakeClient(client))
	{
		return;
	}
	if (g_WeaponsDb != null)
	{
		LoadSpawnWeapons(client);
	}
	if (g_Pending[client][0] != '\0')
	{
		// Give the skin plugins a moment to load this player's data first.
		CreateTimer(2.0, Timer_ApplyPending, GetClientUserId(client), TIMER_FLAG_NO_MAPCHANGE);
	}
}

public Action Timer_ApplyPending(Handle timer, int userid)
{
	int client = GetClientOfUserId(userid);
	if (client == 0 || g_Pending[client][0] == '\0')
	{
		return Plugin_Stop;
	}
	char code[MAX_CODE];
	strcopy(code, sizeof(code), g_Pending[client]);
	g_Pending[client][0] = '\0';
	PrintToChat(client, "%s Steam confirmed your ID, applying your loadout now.", PREFIX);
	ApplyCode(client, code);
	return Plugin_Stop;
}

void LoadSpawnWeapons(int client)
{
	char steamid[32];
	if (!GetClientAuthId(client, AuthId_Steam2, steamid, sizeof(steamid), true))
	{
		return;
	}
	char escaped[72];
	g_WeaponsDb.Escape(steamid, escaped, sizeof(escaped));
	char query[256];
	FormatEx(query, sizeof(query),
		"SELECT primary_index, secondary_index, enabled FROM %sloadout_spawn WHERE steamid = '%s'",
		g_WeaponsPrefix, escaped);
	g_WeaponsDb.Query(OnSpawnWeaponsLoaded, query, GetClientUserId(client));

	FormatEx(query, sizeof(query),
		"SELECT slots FROM %sloadout_slots WHERE steamid = '%s'",
		g_WeaponsPrefix, escaped);
	g_WeaponsDb.Query(OnSlotsLoaded, query, GetClientUserId(client));
}

public void OnSlotsLoaded(Database db, DBResultSet results, const char[] error, any userid)
{
	int client = GetClientOfUserId(userid);
	if (client <= 0)
	{
		return;
	}
	if (results == null)
	{
		LogError("Loading loadout slots failed: %s", error);
		return;
	}
	if (results.FetchRow())
	{
		g_Slots[client] = results.FetchInt(0) & SLOTS_MASK;
	}
}

public void OnSpawnWeaponsLoaded(Database db, DBResultSet results, const char[] error, any userid)
{
	int client = GetClientOfUserId(userid);
	if (client <= 0)
	{
		return;
	}
	if (results == null)
	{
		LogError("Loading spawn weapons failed: %s", error);
		return;
	}
	if (results.FetchRow())
	{
		g_SpawnPrimary[client] = results.FetchInt(0);
		g_SpawnSecondary[client] = results.FetchInt(1);
		g_SpawnEnabled[client] = results.FetchInt(2) != 0;
	}
}

public void OnGlovesDbConnected(Database db, const char[] error, any data)
{
	if (db == null)
	{
		LogError("Cannot connect to the gloves database: %s", error);
		return;
	}
	g_GlovesDb = db;
	g_GlovesSqlite = IsSqlite(db);
}

bool IsSqlite(Database db)
{
	char ident[16];
	db.Driver.GetIdentifier(ident, sizeof(ident));
	return StrEqual(ident, "sqlite");
}

// Diagnostics for players whose Steam ID never gets confirmed.
public void OnClientConnected(int client)
{
	g_ConnectTime[client] = GetEngineTime();
}

public void OnClientAuthorized(int client, const char[] auth)
{
	if (!IsFakeClient(client))
	{
		LogMessage("Steam confirmed %N (%s) %.1f s after connecting", client, auth,
			GetEngineTime() - g_ConnectTime[client]);
	}
}

public Action Command_AuthStatus(int client, int args)
{
	int shown = 0;
	for (int i = 1; i <= MaxClients; i++)
	{
		if (!IsClientConnected(i) || IsFakeClient(i))
		{
			continue;
		}
		char unconfirmed[32];
		char confirmed[32];
		if (!GetClientAuthId(i, AuthId_Steam2, unconfirmed, sizeof(unconfirmed), false))
		{
			strcopy(unconfirmed, sizeof(unconfirmed), "?");
		}
		bool ok = GetClientAuthId(i, AuthId_Steam2, confirmed, sizeof(confirmed), true);
		ReplyToCommand(client, "%N: %s, %s, connected %.0f s ago%s", i, unconfirmed,
			ok ? "confirmed by Steam" : "NOT confirmed by Steam",
			IsClientInGame(i) ? GetClientTime(i) : 0.0,
			g_Pending[i][0] != '\0' ? ", loadout code waiting" : "");
		shown++;
	}
	if (shown == 0)
	{
		ReplyToCommand(client, "No players connected.");
	}
	return Plugin_Handled;
}

public void OnClientDisconnect(int client)
{
	ClearParts(client);
	g_Pending[client][0] = '\0';
	g_LastApply[client] = 0.0;
	g_SpawnPrimary[client] = -1;
	g_SpawnSecondary[client] = -1;
	g_SpawnEnabled[client] = true;
	g_Slots[client] = 0;
}

void ClearParts(int client)
{
	for (int i = 0; i < MAX_PARTS; i++)
	{
		g_Parts[client][i][0] = '\0';
	}
	g_PartsTotal[client] = 0;
}

public Action Command_Lo(int client, int args)
{
	if (client <= 0 || !IsClientInGame(client))
	{
		ReplyToCommand(client, "[Loadout] This command can only be used in-game.");
		return Plugin_Handled;
	}

	// Expected: "<part>/<total> <data>"
	char arg[PART_LEN + 32];
	GetCmdArgString(arg, sizeof(arg));
	TrimString(arg);

	int space = FindCharInString(arg, ' ');
	int slash = FindCharInString(arg, '/');
	if (space < 3 || slash < 1 || slash > space)
	{
		PrintToChat(client, "%s Create a code on the loadout page, then paste the commands it shows.", PREFIX);
		return Plugin_Handled;
	}

	arg[space] = '\0';
	int part = StringToInt(arg);
	int total = StringToInt(arg[slash + 1]);
	char data[PART_LEN + 1];
	strcopy(data, sizeof(data), arg[space + 1]);
	TrimString(data);

	if (total < 1 || total > MAX_PARTS || part < 1 || part > total || data[0] == '\0')
	{
		PrintToChat(client, "%s That doesn't look like a loadout command.", PREFIX);
		return Plugin_Handled;
	}

	float now = GetEngineTime();
	if (part == 1 || g_PartsTotal[client] != total || now - g_PartsTime[client] > PART_TIMEOUT)
	{
		ClearParts(client);
		g_PartsTotal[client] = total;
	}
	strcopy(g_Parts[client][part - 1], PART_LEN + 1, data);
	g_PartsTime[client] = now;

	int have = 0;
	for (int i = 0; i < total; i++)
	{
		if (g_Parts[client][i][0] != '\0')
		{
			have++;
		}
	}
	if (have < total)
	{
		PrintToChat(client, "%s Got part %d of %d.", PREFIX, part, total);
		return Plugin_Handled;
	}

	char code[MAX_CODE];
	code[0] = '\0';
	for (int i = 0; i < total; i++)
	{
		StrCat(code, sizeof(code), g_Parts[client][i]);
	}
	ClearParts(client);

	if (now - g_LastApply[client] < APPLY_COOLDOWN && g_LastApply[client] > 0.0)
	{
		PrintToChat(client, "%s Please wait a few seconds before applying another loadout.", PREFIX);
		return Plugin_Handled;
	}

	ApplyCode(client, code);
	return Plugin_Handled;
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

int Base64Value(int c)
{
	if (c >= 'A' && c <= 'Z') return c - 'A';
	if (c >= 'a' && c <= 'z') return c - 'a' + 26;
	if (c >= '0' && c <= '9') return c - '0' + 52;
	if (c == '-') return 62;
	if (c == '_') return 63;
	return -1;
}

// Returns the number of bytes written, or -1 on invalid input.
int DecodeBase64Url(const char[] str, int[] out, int maxOut)
{
	int buffer = 0;
	int bits = 0;
	int count = 0;
	for (int i = 0; str[i] != '\0'; i++)
	{
		int v = Base64Value(str[i]);
		if (v < 0)
		{
			return -1;
		}
		buffer = ((buffer << 6) | v) & 0xFFFFFF;
		bits += 6;
		if (bits >= 8)
		{
			bits -= 8;
			if (count >= maxOut)
			{
				return -1;
			}
			out[count++] = (buffer >> bits) & 0xFF;
		}
	}
	return count;
}

bool ChecksumOk(const int[] bytes, int length)
{
	int sum1 = 0;
	int sum2 = 0;
	for (int i = 0; i < length - 2; i++)
	{
		sum1 = (sum1 + bytes[i]) % 255;
		sum2 = (sum2 + sum1) % 255;
	}
	return bytes[length - 2] == sum2 && bytes[length - 1] == sum1;
}

void ApplyCode(int client, const char[] code)
{
	int bytes[MAX_BYTES];
	int length = DecodeBase64Url(code, bytes, sizeof(bytes));
	if (length < 3 || !ChecksumOk(bytes, length))
	{
		PrintToChat(client, "%s The code is incomplete or mistyped. Copy it again from the loadout page.", PREFIX);
		return;
	}
	if (bytes[0] != CODE_VERSION)
	{
		PrintToChat(client, "%s This code was made for a different version of the plugin.", PREFIX);
		return;
	}

	int count = sizeof(g_Columns);
	bool weaponSet[sizeof(g_Columns)];
	int paint[sizeof(g_Columns)];
	int wear[sizeof(g_Columns)];
	int seed[sizeof(g_Columns)];
	bool stattrak[sizeof(g_Columns)];
	int knife = -2;           // -2 = unchanged, -1 = random, 0 = default, 33..52 = knife
	bool gloveSet[2];         // 0 = T, 1 = CT
	int gloveDef[2];
	int glovePaint[2];
	int gloveWear[2];
	bool spawnSet = false;    // code carries spawn weapons (possibly "none")
	int spawnPrimary = -1;
	int spawnSecondary = -1;
	bool slotsSet = false;    // code carries loadout slot choices
	int slots = 0;

	int i = 1;
	int end = length - 2;
	while (i < end)
	{
		int tag = bytes[i++];
		if (tag < count)
		{
			if (i + 5 > end) { BadCode(client); return; }
			weaponSet[tag] = true;
			paint[tag] = (bytes[i] << 8) | bytes[i + 1];
			wear[tag] = bytes[i + 2] & 0x7F;
			stattrak[tag] = (bytes[i + 2] & 0x80) != 0;
			seed[tag] = (bytes[i + 3] << 8) | bytes[i + 4];
			i += 5;
		}
		else if (tag == TAG_KNIFE)
		{
			if (i + 1 > end) { BadCode(client); return; }
			int k = bytes[i++];
			if (k == KNIFE_RANDOM)
			{
				knife = -1;
			}
			else if (k == 0 || IsKnifeIndex(k))
			{
				knife = k;
			}
			else
			{
				BadCode(client);
				return;
			}
		}
		else if (tag == TAG_GLOVES_T || tag == TAG_GLOVES_CT)
		{
			if (i + 5 > end) { BadCode(client); return; }
			int team = (tag == TAG_GLOVES_T) ? 0 : 1;
			gloveSet[team] = true;
			gloveDef[team] = (bytes[i] << 8) | bytes[i + 1];
			glovePaint[team] = (bytes[i + 2] << 8) | bytes[i + 3];
			gloveWear[team] = bytes[i + 4];
			if (gloveWear[team] > 100) gloveWear[team] = 100;
			i += 5;
		}
		else if (tag == TAG_SPAWN)
		{
			if (i + 2 > end) { BadCode(client); return; }
			int p = bytes[i];
			int s = bytes[i + 1];
			i += 2;
			if ((p != SPAWN_NONE && !IsPrimaryIndex(p)) || (s != SPAWN_NONE && !IsPistolIndex(s)))
			{
				BadCode(client);
				return;
			}
			spawnSet = true;
			spawnPrimary = (p == SPAWN_NONE) ? -1 : p;
			spawnSecondary = (s == SPAWN_NONE) ? -1 : s;
		}
		else if (tag == TAG_SLOTS)
		{
			if (i + 1 > end) { BadCode(client); return; }
			slots = bytes[i++];
			if (slots & ~SLOTS_MASK) { BadCode(client); return; }
			slotsSet = true;
		}
		else
		{
			BadCode(client);
			return;
		}
	}

	char steamid[32];
	if (!GetClientAuthId(client, AuthId_Steam2, steamid, sizeof(steamid), true))
	{
		// The code is valid; keep it until Steam confirms the ID
		// (OnClientPostAdminCheck), instead of making the player paste it again.
		strcopy(g_Pending[client], sizeof(g_Pending[]), code);
		PrintToChat(client, "%s Code received. Steam hasn't confirmed your ID yet, so it will be applied automatically as soon as it does.", PREFIX);
		return;
	}

	int userid = GetClientUserId(client);
	int weaponCount = 0;
	for (int w = 0; w < count; w++)
	{
		if (weaponSet[w]) weaponCount++;
	}
	bool anySkins = weaponCount > 0 || knife != -2;
	bool anyWeapons = anySkins || spawnSet || slotsSet;   // all of these live in the weapons database
	bool anyGloves = gloveSet[0] || gloveSet[1];

	if (!anyWeapons && !anyGloves)
	{
		PrintToChat(client, "%s This loadout is empty.", PREFIX);
		return;
	}
	if ((anyWeapons && g_WeaponsDb == null) || (anyGloves && g_GlovesDb == null))
	{
		PrintToChat(client, "%s The skin database isn't connected. Ask the admin to check the server log.", PREFIX);
		return;
	}

	g_LastApply[client] = GetEngineTime();

	if (anyWeapons)
	{
		char escaped[72];
		g_WeaponsDb.Escape(steamid, escaped, sizeof(escaped));

		char query[8192];
		Transaction txn = new Transaction();

		if (anySkins)
		{
			FormatEx(query, sizeof(query), "INSERT %s INTO %sweapons (steamid) VALUES ('%s')",
				g_WeaponsSqlite ? "OR IGNORE" : "IGNORE", g_WeaponsPrefix, escaped);
			txn.AddQuery(query);

			int len = FormatEx(query, sizeof(query), "UPDATE %sweapons SET ", g_WeaponsPrefix);
			bool first = true;
			for (int w = 0; w < count; w++)
			{
				if (!weaponSet[w]) continue;
				int s = (seed[w] == SEED_RANDOM || seed[w] > 1000) ? -1 : seed[w];
				len += FormatEx(query[len], sizeof(query) - len,
					"%s%s = %d, %s_float = %.2f, %s_trak = %d, %s_seed = %d",
					first ? "" : ", ",
					g_Columns[w], paint[w],
					g_Columns[w], float(wear[w]) / 100.0,
					g_Columns[w], stattrak[w] ? 1 : 0,
					g_Columns[w], s);
				first = false;
			}
			if (knife != -2)
			{
				len += FormatEx(query[len], sizeof(query) - len, "%sknife = %d", first ? "" : ", ", knife);
			}
			FormatEx(query[len], sizeof(query) - len, " WHERE steamid = '%s'", escaped);
			txn.AddQuery(query);
		}

		if (spawnSet)
		{
			FormatEx(query, sizeof(query), "INSERT %s INTO %sloadout_spawn (steamid) VALUES ('%s')",
				g_WeaponsSqlite ? "OR IGNORE" : "IGNORE", g_WeaponsPrefix, escaped);
			txn.AddQuery(query);
			FormatEx(query, sizeof(query),
				"UPDATE %sloadout_spawn SET primary_index = %d, secondary_index = %d WHERE steamid = '%s'",
				g_WeaponsPrefix, spawnPrimary, spawnSecondary, escaped);
			txn.AddQuery(query);

			g_SpawnPrimary[client] = spawnPrimary;
			g_SpawnSecondary[client] = spawnSecondary;
		}

		if (slotsSet)
		{
			FormatEx(query, sizeof(query), "INSERT %s INTO %sloadout_slots (steamid) VALUES ('%s')",
				g_WeaponsSqlite ? "OR IGNORE" : "IGNORE", g_WeaponsPrefix, escaped);
			txn.AddQuery(query);
			FormatEx(query, sizeof(query),
				"UPDATE %sloadout_slots SET slots = %d WHERE steamid = '%s'",
				g_WeaponsPrefix, slots, escaped);
			txn.AddQuery(query);

			// Takes effect for the next weapon CS:GO hands out.
			g_Slots[client] = slots;
		}

		// Remember what changed, so only those weapons get swapped afterwards.
		int maskLo = 0;
		int maskHi = 0;
		bool knifeChanged = knife != -2;
		for (int w = 0; w < count; w++)
		{
			if (!weaponSet[w]) continue;
			if (w < 32) maskLo |= (1 << w);
			else maskHi |= (1 << (w - 32));
			if (IsKnifeIndex(w)) knifeChanged = true;
		}
		DataPack pack = new DataPack();
		pack.WriteCell(userid);
		pack.WriteCell(maskLo);
		pack.WriteCell(maskHi);
		pack.WriteCell(knifeChanged);
		pack.WriteCell(spawnSet);
		pack.WriteCell(anySkins);
		g_WeaponsDb.Execute(txn, OnWeaponsSaved, OnSaveFailed, pack);
	}

	if (anyGloves)
	{
		char escaped[72];
		g_GlovesDb.Escape(steamid, escaped, sizeof(escaped));

		char query[512];
		Transaction txn = new Transaction();

		FormatEx(query, sizeof(query), "INSERT %s INTO %sgloves (steamid) VALUES ('%s')",
			g_GlovesSqlite ? "OR IGNORE" : "IGNORE", g_GlovesPrefix, escaped);
		txn.AddQuery(query);

		char team[2][4] = { "t", "ct" };
		int len = FormatEx(query, sizeof(query), "UPDATE %sgloves SET ", g_GlovesPrefix);
		bool first = true;
		for (int t = 0; t < 2; t++)
		{
			if (!gloveSet[t]) continue;
			len += FormatEx(query[len], sizeof(query) - len,
				"%s%s_group = %d, %s_glove = %d, %s_float = %.2f",
				first ? "" : ", ",
				team[t], gloveDef[t], team[t], glovePaint[t], team[t], float(gloveWear[t]) / 100.0);
			first = false;
		}
		FormatEx(query[len], sizeof(query) - len, " WHERE steamid = '%s'", escaped);
		txn.AddQuery(query);

		DataPack pack = new DataPack();
		pack.WriteCell(userid);
		g_GlovesDb.Execute(txn, OnGlovesSaved, OnSaveFailed, pack);
	}

	if (weaponCount > 0 || knife != -2 || anyGloves)
	{
		PrintToChat(client, "%s Saving %d weapon skin(s)%s%s...", PREFIX, weaponCount,
			knife != -2 ? ", knife" : "", anyGloves ? ", gloves" : "");
	}
}

// Knife entries in the weapon list: 33..46 and 48..52 (47 is the MP5-SD).
bool IsKnifeIndex(int index)
{
	return (index >= 33 && index <= 46) || (index >= 48 && index <= 52);
}

void BadCode(int client)
{
	PrintToChat(client, "%s The code is damaged. Copy it again from the loadout page.", PREFIX);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

public void OnWeaponsSaved(Database db, any data, int numQueries, DBResultSet[] results, any[] queryData)
{
	DataPack pack = view_as<DataPack>(data);
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	pack.ReadCell(); // maskLo
	pack.ReadCell(); // maskHi
	pack.ReadCell(); // knifeChanged
	pack.ReadCell(); // spawnSet
	bool anySkins = view_as<bool>(pack.ReadCell());

	// The weapons plugin reads a player's skins from the database when it
	// loads, so reloading it picks up the new values for everyone.
	if (anySkins)
	{
		ServerCommand("sm plugins reload weapons");
	}

	if (client > 0 && IsClientInGame(client))
	{
		if (anySkins)
		{
			PrintToChat(client, "%s Weapon skins saved, applying...", PREFIX);
		}
		else
		{
			PrintToChat(client, "%s Loadout saved.", PREFIX);
		}
	}
	// The timer closes the pack when it's done.
	CreateTimer(anySkins ? REFRESH_DELAY : 0.1, Timer_RefreshWeapons, pack, TIMER_FLAG_NO_MAPCHANGE | TIMER_DATA_HNDL_CLOSE);
}

public void OnGlovesSaved(Database db, any data, int numQueries, DBResultSet[] results, any[] queryData)
{
	ServerCommand("sm plugins reload gloves");

	DataPack pack = view_as<DataPack>(data);
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	if (client > 0 && IsClientInGame(client))
	{
		PrintToChat(client, "%s Gloves saved, applying...", PREFIX);
	}
	CreateTimer(REFRESH_DELAY, Timer_RefreshGloves, pack, TIMER_FLAG_NO_MAPCHANGE | TIMER_DATA_HNDL_CLOSE);
}

public void OnSaveFailed(Database db, any data, int numQueries, const char[] error, int failIndex, any[] queryData)
{
	DataPack pack = view_as<DataPack>(data);
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	delete pack;

	LogError("Saving a loadout failed (query %d): %s", failIndex, error);
	if (client > 0 && IsClientInGame(client))
	{
		PrintToChat(client, "%s Saving failed. The admin can find the reason in the SourceMod error log.", PREFIX);
	}
}

// ---------------------------------------------------------------------------
// Applying without a respawn
// ---------------------------------------------------------------------------

// Swaps the weapons the player is carrying for freshly given ones, the same
// way the weapons plugin does when a skin is picked in !ws. Its item hook
// puts the new skin on the new weapon.
public Action Timer_RefreshWeapons(Handle timer, DataPack pack)
{
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	int maskLo = pack.ReadCell();
	int maskHi = pack.ReadCell();
	bool knifeChanged = view_as<bool>(pack.ReadCell());
	bool spawnSet = view_as<bool>(pack.ReadCell());

	if (client <= 0 || !IsClientInGame(client))
	{
		return Plugin_Stop;
	}
	if (!IsPlayerAlive(client))
	{
		PrintToChat(client, "%s Your new skins will be there when you respawn.", PREFIX);
		return Plugin_Stop;
	}

	// Collect first, then swap: swapping changes the weapon list.
	// Knives are handled separately so the player always ends up with exactly one.
	int weapons[64];
	int indexes[64];
	int found = 0;
	int knives[8];
	int knifeCount = 0;
	bool knifeActive = false;
	int active = GetEntPropEnt(client, Prop_Send, "m_hActiveWeapon");
	int size = GetEntPropArraySize(client, Prop_Send, "m_hMyWeapons");
	for (int i = 0; i < size && found < sizeof(weapons); i++)
	{
		int weapon = GetEntPropEnt(client, Prop_Send, "m_hMyWeapons", i);
		if (weapon <= MaxClients || !IsValidEntity(weapon))
		{
			continue;
		}

		int def = GetEntProp(weapon, Prop_Send, "m_iItemDefinitionIndex");
		if (IsKnifeDefIndex(def))
		{
			if (knifeCount < sizeof(knives))
			{
				knives[knifeCount++] = weapon;
				if (weapon == active) knifeActive = true;
			}
			continue;
		}

		int index = IndexByDefIndex(def);
		if (index < 0)
		{
			continue;
		}
		bool wanted = (index < 32) ? (maskLo & (1 << index)) != 0 : (maskHi & (1 << (index - 32))) != 0;
		if (!wanted)
		{
			continue;
		}

		// Leave weapons picked up from other players alone, like the weapons plugin does.
		int previousOwner = GetEntPropEnt(weapon, Prop_Send, "m_hPrevOwner");
		if (previousOwner > 0 && previousOwner != client)
		{
			continue;
		}

		weapons[found] = weapon;
		indexes[found] = index;
		found++;
	}

	for (int i = 0; i < found; i++)
	{
		SwapWeapon(client, weapons[i], indexes[i]);
	}

	// Knife: remove every knife the player has, then give exactly one.
	if (knifeCount > 0 && (knifeChanged || knifeCount > 1))
	{
		for (int i = 0; i < knifeCount; i++)
		{
			RemovePlayerItem(client, knives[i]);
			AcceptEntityInput(knives[i], "KillHierarchy");
		}
		// The weapons plugin turns this into the player's chosen knife.
		int knife = GiveItem(client, "weapon_knife");
		if (knife != -1)
		{
			found++;
			int knifeRef = EntIndexToEntRef(knife);

			DataPack checkPack;
			CreateDataTimer(0.3, Timer_SingleKnife, checkPack, TIMER_FLAG_NO_MAPCHANGE);
			checkPack.WriteCell(GetClientUserId(client));
			checkPack.WriteCell(knifeRef);

			if (knifeActive)
			{
				DataPack selectPack;
				CreateDataTimer(0.1, Timer_SelectWeapon, selectPack, TIMER_FLAG_NO_MAPCHANGE);
				selectPack.WriteCell(GetClientUserId(client));
				selectPack.WriteCell(knifeRef);
			}
		}
	}

	if (spawnSet && IsDeathmatch() && g_SpawnEnabled[client])
	{
		found += GiveSpawnWeapons(client);
	}

	if (found > 0)
	{
		PrintToChat(client, "%s Done, your new skins are on.", PREFIX);
	}
	else
	{
		PrintToChat(client, "%s Done. Your new skins show up on those weapons the next time you get them.", PREFIX);
	}
	return Plugin_Stop;
}

// Safety net: if anything left the player with more than one knife, keep
// only the one we just gave.
public Action Timer_SingleKnife(Handle timer, DataPack pack)
{
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	int keep = EntRefToEntIndex(pack.ReadCell());
	if (client <= 0 || !IsClientInGame(client) || !IsPlayerAlive(client) || keep == INVALID_ENT_REFERENCE)
	{
		return Plugin_Stop;
	}

	int size = GetEntPropArraySize(client, Prop_Send, "m_hMyWeapons");
	for (int i = 0; i < size; i++)
	{
		int weapon = GetEntPropEnt(client, Prop_Send, "m_hMyWeapons", i);
		if (weapon <= MaxClients || weapon == keep || !IsValidEntity(weapon))
		{
			continue;
		}
		if (IsKnifeDefIndex(GetEntProp(weapon, Prop_Send, "m_iItemDefinitionIndex")))
		{
			RemovePlayerItem(client, weapon);
			AcceptEntityInput(weapon, "KillHierarchy");
		}
	}
	return Plugin_Stop;
}

// index = entry in g_Columns (not used for knives; see Timer_RefreshWeapons).
void SwapWeapon(int client, int weapon, int index)
{
	bool wasActive = GetEntPropEnt(client, Prop_Send, "m_hActiveWeapon") == weapon;
	int clip = -1;
	int reserve = -1;
	int ammo = -1;
	int offset = -1;

	if (index >= 0)
	{
		int ammoType = GetEntProp(weapon, Prop_Data, "m_iPrimaryAmmoType");
		if (ammoType >= 0)
		{
			offset = FindDataMapInfo(client, "m_iAmmo") + ammoType * 4;
			ammo = GetEntData(client, offset);
		}
		clip = GetEntProp(weapon, Prop_Send, "m_iClip1");
		reserve = GetEntProp(weapon, Prop_Send, "m_iPrimaryReserveAmmoCount");
	}

	RemovePlayerItem(client, weapon);
	AcceptEntityInput(weapon, "KillHierarchy");

	char classname[48];
	if (index >= 0)
	{
		FormatEx(classname, sizeof(classname), "weapon_%s", g_Columns[index]);
	}
	else
	{
		// The weapons plugin turns this into the player's chosen knife.
		strcopy(classname, sizeof(classname), "weapon_knife");
	}

	int fresh = GiveItem(client, classname);
	if (fresh == -1)
	{
		return;
	}

	if (index >= 0)
	{
		if (clip != -1) SetEntProp(fresh, Prop_Send, "m_iClip1", clip);
		if (reserve != -1) SetEntProp(fresh, Prop_Send, "m_iPrimaryReserveAmmoCount", reserve);
		if (offset != -1 && ammo != -1)
		{
			DataPack ammoPack;
			CreateDataTimer(0.1, Timer_RestoreAmmo, ammoPack, TIMER_FLAG_NO_MAPCHANGE);
			ammoPack.WriteCell(GetClientUserId(client));
			ammoPack.WriteCell(offset);
			ammoPack.WriteCell(ammo);
		}
	}

	if (wasActive)
	{
		DataPack selectPack;
		CreateDataTimer(0.1, Timer_SelectWeapon, selectPack, TIMER_FLAG_NO_MAPCHANGE);
		selectPack.WriteCell(GetClientUserId(client));
		selectPack.WriteCell(EntIndexToEntRef(fresh));
	}
}

public Action Timer_RestoreAmmo(Handle timer, DataPack pack)
{
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	int offset = pack.ReadCell();
	int ammo = pack.ReadCell();
	if (client > 0 && IsClientInGame(client) && IsPlayerAlive(client))
	{
		SetEntData(client, offset, ammo, 4, true);
	}
	return Plugin_Stop;
}

public Action Timer_SelectWeapon(Handle timer, DataPack pack)
{
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	int weapon = EntRefToEntIndex(pack.ReadCell());
	if (client > 0 && IsClientInGame(client) && IsPlayerAlive(client) && weapon != INVALID_ENT_REFERENCE)
	{
		char classname[64];
		GetEntityClassname(weapon, classname, sizeof(classname));
		FakeClientCommandEx(client, "use %s", classname);
	}
	return Plugin_Stop;
}

// Asks the gloves plugin to put the gloves on again, the same way its own
// !gloves menu does after a choice.
public Action Timer_RefreshGloves(Handle timer, DataPack pack)
{
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	if (client <= 0 || !IsClientInGame(client) || !IsPlayerAlive(client))
	{
		return Plugin_Stop;
	}

	Handle gloves = FindPluginByFile("gloves.smx");
	Function give = INVALID_FUNCTION;
	if (gloves != null)
	{
		give = GetFunctionByName(gloves, "GivePlayerGloves");
	}
	if (give == INVALID_FUNCTION)
	{
		PrintToChat(client, "%s Your new gloves will be there when you respawn.", PREFIX);
		return Plugin_Stop;
	}

	// Clear the active weapon for a moment so the view model redraws.
	int active = GetEntPropEnt(client, Prop_Send, "m_hActiveWeapon");
	if (active != -1)
	{
		SetEntPropEnt(client, Prop_Send, "m_hActiveWeapon", -1);
	}

	Call_StartFunction(gloves, give);
	Call_PushCell(client);
	Call_Finish();

	if (active != -1)
	{
		DataPack activePack;
		CreateDataTimer(0.1, Timer_RestoreActive, activePack, TIMER_FLAG_NO_MAPCHANGE);
		activePack.WriteCell(GetClientUserId(client));
		activePack.WriteCell(EntIndexToEntRef(active));
	}
	return Plugin_Stop;
}

public Action Timer_RestoreActive(Handle timer, DataPack pack)
{
	pack.Reset();
	int client = GetClientOfUserId(pack.ReadCell());
	int weapon = EntRefToEntIndex(pack.ReadCell());
	if (client > 0 && IsClientInGame(client) && IsPlayerAlive(client) && weapon != INVALID_ENT_REFERENCE)
	{
		SetEntPropEnt(client, Prop_Send, "m_hActiveWeapon", weapon);
	}
	return Plugin_Stop;
}

bool IsKnifeDefIndex(int def)
{
	// 42 / 59: default CT / T knife, 500..525: the other knives.
	return def == 42 || def == 59 || (def >= 500 && def <= 525);
}

int IndexByDefIndex(int def)
{
	for (int i = 0; i < sizeof(g_DefIndex); i++)
	{
		if (g_DefIndex[i] == def)
		{
			return i;
		}
	}
	return -1;
}

// ---------------------------------------------------------------------------
// Spawn weapons (deathmatch)
// ---------------------------------------------------------------------------

bool IsDeathmatch()
{
	return g_GameType != null && g_GameMode != null && g_GameType.IntValue == 1 && g_GameMode.IntValue == 2;
}

// Pistols: Desert Eagle .. R8 Revolver in the weapon list.
bool IsPistolIndex(int index)
{
	return index >= 4 && index <= 13;
}

// Rifles, SMGs and heavy weapons: everything that isn't a pistol or a knife.
bool IsPrimaryIndex(int index)
{
	return (index >= 0 && index <= 3) || (index >= 14 && index <= 32) || index == 47;
}

// Gives the player's primary and pistol, replacing what's in those slots.
// Returns how many weapons were given.
int GiveSpawnWeapons(int client)
{
	int given = 0;
	given += GiveSpawnWeapon(client, 0, g_SpawnPrimary[client]);    // slot 0: primary
	given += GiveSpawnWeapon(client, 1, g_SpawnSecondary[client]);  // slot 1: pistol
	return given;
}

int GiveSpawnWeapon(int client, int slot, int index)
{
	if (index < 0 || index >= sizeof(g_Columns))
	{
		return 0;
	}
	int current = GetPlayerWeaponSlot(client, slot);
	if (current != -1)
	{
		if (GetEntProp(current, Prop_Send, "m_iItemDefinitionIndex") == g_DefIndex[index])
		{
			return 0; // already has it
		}
		RemovePlayerItem(client, current);
		AcceptEntityInput(current, "KillHierarchy");
	}
	char classname[48];
	FormatEx(classname, sizeof(classname), "weapon_%s", g_Columns[index]);
	return GiveItem(client, classname) != -1 ? 1 : 0;
}

public void Event_PlayerSpawn(Event event, const char[] name, bool dontBroadcast)
{
	int userid = event.GetInt("userid");
	int client = GetClientOfUserId(userid);
	if (client <= 0 || IsFakeClient(client) || !IsDeathmatch() || !g_SpawnEnabled[client])
	{
		return;
	}
	if (g_SpawnPrimary[client] < 0 && g_SpawnSecondary[client] < 0)
	{
		return;
	}
	// The game hands out its own spawn items right after this event; wait a moment.
	CreateTimer(0.2, Timer_SpawnGive, userid, TIMER_FLAG_NO_MAPCHANGE);
}

public Action Timer_SpawnGive(Handle timer, any userid)
{
	int client = GetClientOfUserId(userid);
	if (client > 0 && IsClientInGame(client) && IsPlayerAlive(client) && IsDeathmatch() && g_SpawnEnabled[client])
	{
		GiveSpawnWeapons(client);
	}
	return Plugin_Stop;
}

public Action Command_SpawnWeapons(int client, int args)
{
	if (client <= 0 || !IsClientInGame(client))
	{
		ReplyToCommand(client, "[Loadout] This command can only be used in-game.");
		return Plugin_Handled;
	}
	if (g_SpawnPrimary[client] < 0 && g_SpawnSecondary[client] < 0)
	{
		PrintToChat(client, "%s You haven't picked spawn weapons yet. Tick \"Spawn with\" on the loadout page.", PREFIX);
		return Plugin_Handled;
	}

	g_SpawnEnabled[client] = !g_SpawnEnabled[client];
	if (g_SpawnEnabled[client])
	{
		PrintToChat(client, "%s Spawn weapons \x04on\x01: you get your picks at every deathmatch spawn.", PREFIX);
	}
	else
	{
		PrintToChat(client, "%s Spawn weapons \x02off\x01: normal deathmatch weapons again.", PREFIX);
	}

	// Remember it across reconnects.
	char steamid[32];
	if (g_WeaponsDb != null && GetClientAuthId(client, AuthId_Steam2, steamid, sizeof(steamid), true))
	{
		char escaped[72];
		g_WeaponsDb.Escape(steamid, escaped, sizeof(escaped));
		char query[256];
		FormatEx(query, sizeof(query), "UPDATE %sloadout_spawn SET enabled = %d WHERE steamid = '%s'",
			g_WeaponsPrefix, g_SpawnEnabled[client] ? 1 : 0, escaped);
		g_WeaponsDb.Query(OnSpawnToggleSaved, query);
	}
	return Plugin_Handled;
}

public void OnSpawnToggleSaved(Database db, DBResultSet results, const char[] error, any data)
{
	if (results == null)
	{
		LogError("Saving the spawn weapons switch failed: %s", error);
	}
}
