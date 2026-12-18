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

#pragma semicolon 1
#pragma newdecls required
#pragma dynamic 65536

#define PLUGIN_VERSION "1.0.0"

#define CODE_VERSION   1
#define MAX_PARTS      10
#define PART_LEN       100
#define MAX_CODE       (MAX_PARTS * PART_LEN + 1)
#define MAX_BYTES      800
#define PART_TIMEOUT   120.0
#define APPLY_COOLDOWN 10.0

#define TAG_KNIFE      0xF0
#define TAG_GLOVES_T   0xF1
#define TAG_GLOVES_CT  0xF2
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

public void OnPluginStart()
{
	RegConsoleCmd("sm_lo", Command_Lo, "Apply a loadout code: sm_lo <part>/<total> <data>");
	RegConsoleCmd("sm_loadout", Command_Lo, "Apply a loadout code: sm_loadout <part>/<total> <data>");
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

public void OnClientDisconnect(int client)
{
	ClearParts(client);
	g_LastApply[client] = 0.0;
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
		else
		{
			BadCode(client);
			return;
		}
	}

	char steamid[32];
	if (!GetClientAuthId(client, AuthId_Steam2, steamid, sizeof(steamid), true))
	{
		PrintToChat(client, "%s Steam hasn't confirmed your ID yet. Try again in a moment.", PREFIX);
		return;
	}

	int userid = GetClientUserId(client);
	int weaponCount = 0;
	for (int w = 0; w < count; w++)
	{
		if (weaponSet[w]) weaponCount++;
	}
	bool anyWeapons = weaponCount > 0 || knife != -2;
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

		g_WeaponsDb.Execute(txn, OnWeaponsSaved, OnSaveFailed, userid);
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

		g_GlovesDb.Execute(txn, OnGlovesSaved, OnSaveFailed, userid);
	}

	PrintToChat(client, "%s Saving %d weapon skin(s)%s%s...", PREFIX, weaponCount,
		knife != -2 ? ", knife" : "", anyGloves ? ", gloves" : "");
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

public void OnWeaponsSaved(Database db, any userid, int numQueries, DBResultSet[] results, any[] queryData)
{
	// The weapons plugin reads a player's skins from the database when it
	// loads, so reloading it picks up the new values for everyone.
	ServerCommand("sm plugins reload weapons");
	NotifySaved(userid, "Weapon skins");
}

public void OnGlovesSaved(Database db, any userid, int numQueries, DBResultSet[] results, any[] queryData)
{
	ServerCommand("sm plugins reload gloves");
	NotifySaved(userid, "Gloves");
}

void NotifySaved(int userid, const char[] what)
{
	int client = GetClientOfUserId(userid);
	if (client > 0 && IsClientInGame(client))
	{
		PrintToChat(client, "%s %s saved. You'll see them after your next respawn.", PREFIX, what);
	}
}

public void OnSaveFailed(Database db, any userid, int numQueries, const char[] error, int failIndex, any[] queryData)
{
	LogError("Saving a loadout failed (query %d): %s", failIndex, error);
	int client = GetClientOfUserId(userid);
	if (client > 0 && IsClientInGame(client))
	{
		PrintToChat(client, "%s Saving failed. The admin can find the reason in the SourceMod error log.", PREFIX);
	}
}
